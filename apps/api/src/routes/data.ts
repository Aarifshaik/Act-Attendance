import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import {
  importCommitSchema,
  resetEventSchema,
  resolveResetTargets,
  type ImportPreviewResponse,
  type ResetTargets,
} from '@markme/shared';
import type { AppEnv } from '../config/env.js';
import type { AppDatabase } from '../db/index.js';
import { appMeta, attendance, auditLogs, employees, refreshTokens, regions, users } from '../db/schema.js';
import type { RealtimeEmitters } from '../realtime/socket.js';
import { recordAuditLog } from '../services/audit.js';
import { listEmployeesWithAttendance, listRegions } from '../services/employeesQuery.js';
import { ImportPreviewCache } from '../services/importCache.js';
import {
  buildAttendanceCsv,
  buildAttendanceExcel,
  buildTemplateCsv,
  buildTemplateWorkbook,
  parseEmployeeSpreadsheet,
} from '../services/spreadsheet.js';
import { BadRequestError } from '../utils/errors.js';
import { getQueryString } from '../utils/http.js';

export function createDataRouter(
  db: AppDatabase,
  sqlite: Database.Database,
  dbPath: string,
  config: Pick<AppEnv, 'nodeEnv' | 'adminUsername' | 'adminPassword' | 'adminDisplayName'>,
  requireAuth: RequestHandler,
  requireAdmin: RequestHandler,
  emitters: RealtimeEmitters
): Router {
  const router = Router();
  const previewCache = new ImportPreviewCache();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (ext !== '.csv' && ext !== '.xlsx') {
        cb(new BadRequestError('Only .csv and .xlsx files are supported', 'UNSUPPORTED_FILE_FORMAT'));
        return;
      }
      cb(null, true);
    },
  });

  router.use(requireAuth, requireAdmin);

  router.post('/import/preview', upload.single('file'), async (req, res) => {
    if (!req.file) {
      throw new BadRequestError('No file uploaded under field "file"', 'NO_FILE');
    }

    const parsed = await parseEmployeeSpreadsheet(req.file.buffer, req.file.originalname);
    const cached = previewCache.save({
      filename: req.file.originalname,
      rows: parsed.rows,
      detectedRegions: parsed.detectedRegions,
    });

    const response: ImportPreviewResponse = {
      previewId: cached.previewId,
      filename: cached.filename,
      totalRows: parsed.totalRows,
      validRows: parsed.rows.length,
      eligibleCount: parsed.eligibleCount,
      ineligibleCount: parsed.ineligibleCount,
      detectedRegions: parsed.detectedRegions,
      sampleRows: parsed.rows.slice(0, 25),
      warnings: parsed.warnings,
      errors: parsed.errors,
    };

    res.json(response);
  });

  router.post('/import/commit', (req, res) => {
    const input = importCommitSchema.parse(req.body);
    const preview = previewCache.consume(input.previewId);

    if (preview.rows.length === 0) {
      throw new BadRequestError('Import preview contains no valid rows to import', 'NO_VALID_ROWS');
    }

    const now = new Date().toISOString();

    const result = db.transaction((tx) => {
      const existingRegions = tx.select().from(regions).all();
      const regionByLower = new Map<string, string>();
      for (const r of existingRegions) {
        regionByLower.set(r.name.toLowerCase(), r.name);
      }

      const addedRegions: string[] = [];
      for (const regionName of preview.detectedRegions) {
        const lower = regionName.toLowerCase();
        if (!regionByLower.has(lower)) {
          tx.insert(regions)
            .values({
              name: regionName,
              isActive: 1,
              createdAt: now,
            })
            .run();
          regionByLower.set(lower, regionName);
          addedRegions.push(regionName);
        }
      }
      const regionsAdded = addedRegions.length;

      if (input.mode === 'replace') {
        tx.delete(employees).run();
      }

      for (const row of preview.rows) {
        const canonicalCluster = regionByLower.get(row.cluster.toLowerCase()) ?? row.cluster;
        tx.insert(employees)
          .values({
            empId: row.empId,
            name: row.name,
            cluster: canonicalCluster,
            eligibility: row.eligibility,
            eligibleChildrenCount: row.eligibleChildrenCount,
            expectedCount: row.expectedCount,
            kidsJson: JSON.stringify(row.kids),
            isWalkIn: 0,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: employees.empId,
            set: {
              name: row.name,
              cluster: canonicalCluster,
              eligibility: row.eligibility,
              eligibleChildrenCount: row.eligibleChildrenCount,
              expectedCount: row.expectedCount,
              kidsJson: JSON.stringify(row.kids),
              isWalkIn: 0,
              updatedAt: now,
            },
          })
          .run();
      }

      tx.insert(appMeta)
        .values({ key: 'last_roster_reload_at', value: now })
        .onConflictDoUpdate({
          target: appMeta.key,
          set: { value: now },
        })
        .run();

      recordAuditLog(tx, {
        action: 'IMPORT',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          filename: preview.filename,
          mode: input.mode,
          importedCount: preview.rows.length,
          regionsAdded,
        },
        createdAt: now,
      });

      return {
        importedCount: preview.rows.length,
        regionsAdded,
        addedRegions,
        mode: input.mode,
      };
    });

    emitters.regionsUpdated({ regions: listRegions(db) });
    emitters.rosterReloaded({ reason: 'import', syncedAt: now });

    res.json(result);
  });

  router.get('/template', async (req, res) => {
    const format = (getQueryString(req.query.format) ?? 'csv').toLowerCase();
    if (format === 'xlsx') {
      const buffer = await buildTemplateWorkbook();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="markme-roster-template.xlsx"'
      );
      res.send(buffer);
      return;
    }

    if (format !== 'csv') {
      throw new BadRequestError('Invalid template format; expected csv or xlsx', 'INVALID_FORMAT');
    }

    const csv = buildTemplateCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="markme-roster-template.csv"');
    res.send(csv);
  });

  router.get('/export/excel', async (_req, res) => {
    const allEmployees = listEmployeesWithAttendance(db);
    const regionNames = listRegions(db).map((r) => r.name);
    const buffer = await buildAttendanceExcel(allEmployees, regionNames);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="markme-attendance-export.xlsx"'
    );
    res.send(buffer);
  });

  router.get('/export/csv', (req, res) => {
    const cluster = getQueryString(req.query.cluster);
    const status = getQueryString(req.query.status);
    const allEmployees = listEmployeesWithAttendance(db);
    const csv = buildAttendanceCsv(allEmployees, { cluster, status });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="markme-attendance-export.csv"');
    res.send(csv);
  });

  router.get('/backup', async (_req, res, next) => {
    if (dbPath === ':memory:' || dbPath.startsWith('file::memory:')) {
      throw new BadRequestError(
        'SQLite file backup is not supported for in-memory databases',
        'IN_MEMORY_BACKUP_UNSUPPORTED'
      );
    }

    const tmpFile = path.join(os.tmpdir(), `markme-backup-${crypto.randomUUID()}.db`);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      fs.promises.unlink(tmpFile).catch(() => {});
    };

    res.on('close', cleanup);

    try {
      await sqlite.backup(tmpFile);
      res.setHeader('Content-Type', 'application/x-sqlite3');
      res.setHeader('Content-Disposition', 'attachment; filename="markme-backup.db"');

      const stream = fs.createReadStream(tmpFile);
      stream.on('error', (err) => {
        cleanup();
        if (res.headersSent) {
          res.destroy(err);
          return;
        }
        next(err);
      });
      stream.on('end', cleanup);
      stream.pipe(res);
    } catch (err) {
      cleanup();
      throw err;
    }
  });

  router.post('/reset', async (req, res) => {
    const input = resetEventSchema.parse(req.body);
    const effective: ResetTargets = input.targets
      ? resolveResetTargets(input.targets)
      : input.mode === 'attendance_only'
        ? resolveResetTargets({ attendance: true })
        : resolveResetTargets({ everything: true });

    const now = new Date().toISOString();
    const reseedPasswordHash = effective.everything
      ? await bcrypt.hash(config.adminPassword, 12)
      : null;

    db.transaction((tx) => {
      if (effective.attendance) {
        tx.delete(attendance).run();
      }
      if (effective.employees) {
        tx.delete(employees).run();
      }
      if (effective.kioskUsersAndRegions) {
        tx.delete(users).where(eq(users.role, 'kiosk')).run();
        tx.delete(regions).run();
      }

      if (effective.everything) {
        tx.delete(refreshTokens).run();
        tx.delete(users).run();
        tx.delete(auditLogs).run();
        tx.delete(appMeta).run();

        tx.insert(users)
          .values({
            username: config.adminUsername,
            passwordHash: reseedPasswordHash!,
            displayName: config.adminDisplayName,
            role: 'admin',
            isActive: 1,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      } else if (effective.auditLogs) {
        tx.delete(auditLogs).run();
      }

      if (effective.attendance || effective.employees || effective.everything) {
        tx.insert(appMeta)
          .values({ key: 'last_roster_reload_at', value: now })
          .onConflictDoUpdate({
            target: appMeta.key,
            set: { value: now },
          })
          .run();
      }

      if (!effective.everything && !effective.auditLogs) {
        recordAuditLog(tx, {
          action: 'RESET',
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
          details: { targets: effective },
          createdAt: now,
        });
      }
    });

    if (effective.kioskUsersAndRegions || effective.everything) {
      emitters.regionsUpdated({ regions: [] });
    }
    if (effective.kioskUsersAndRegions || effective.everything) {
      // Kiosk users (and for a full reset, the admin) were deleted: drop their sockets.
      emitters.refreshAccess();
    }
    if (effective.attendance || effective.employees || effective.everything) {
      emitters.rosterReloaded({ reason: 'reset', syncedAt: now });
    }

    if (effective.everything) {
      const isProd = config.nodeEnv === 'production';
      res.clearCookie('markme_refresh', {
        httpOnly: true,
        secure: isProd,
        sameSite: (isProd ? 'none' : 'lax') as 'none' | 'lax',
        path: '/api/auth',
      });
    }

    res.json({
      ok: true,
      targets: effective,
      requiresRelogin: effective.everything,
      syncedAt: now,
    });
  });

  return router;
}
