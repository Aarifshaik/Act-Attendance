import { eq, sql } from 'drizzle-orm';
import { Router, type RequestHandler } from 'express';
import { regionSchema, updateRegionSchema } from '@markme/shared';
import type { AppDatabase } from '../db/index.js';
import { toRegionRecord } from '../db/mappers.js';
import { appMeta, attendance, employees, regions } from '../db/schema.js';
import type { RealtimeEmitters } from '../realtime/socket.js';
import { recordAuditLog } from '../services/audit.js';
import { listRegions } from '../services/employeesQuery.js';
import { isAdmin } from '../services/regionAccess.js';
import { ConflictError, NotFoundError } from '../utils/errors.js';
import { parsePositiveIntId } from '../utils/http.js';

export function createRegionsRouter(
  db: AppDatabase,
  requireAuth: RequestHandler,
  requireAdmin: RequestHandler,
  emitters: RealtimeEmitters
): Router {
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    const user = req.user!;
    res.json({ regions: listRegions(db, isAdmin(user) ? undefined : user.assignedRegions) });
  });

  router.post('/', requireAuth, requireAdmin, (req, res) => {
    const input = regionSchema.parse(req.body);
    const now = new Date().toISOString();

    const created = db.transaction((tx) => {
      const duplicate = tx
        .select({ id: regions.id })
        .from(regions)
        .where(sql`lower(${regions.name}) = lower(${input.name})`)
        .limit(1)
        .all()[0];

      if (duplicate) {
        throw new ConflictError(`Region "${input.name}" already exists`, 'REGION_EXISTS');
      }

      const row = tx
        .insert(regions)
        .values({
          name: input.name,
          isActive: input.isActive ? 1 : 0,
          createdAt: now,
        })
        .returning()
        .all()[0];

      recordAuditLog(tx, {
        action: 'REGION_CREATED',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: { regionId: row.id, name: row.name },
        createdAt: now,
      });

      return toRegionRecord(row);
    });

    emitters.regionsUpdated({ regions: listRegions(db) });
    res.status(201).json({ region: created });
  });

  router.patch('/:id', requireAuth, requireAdmin, (req, res) => {
    const id = parsePositiveIntId(req.params.id, 'region ID');
    const input = updateRegionSchema.parse(req.body);
    const now = new Date().toISOString();

    const { updated, renamedEmployees } = db.transaction((tx) => {
      const existing = tx.select().from(regions).where(eq(regions.id, id)).limit(1).all()[0];
      if (!existing) {
        throw new NotFoundError('Region not found', 'REGION_NOT_FOUND');
      }

      if (input.name !== undefined && input.name !== existing.name) {
        const collision = tx
          .select({ id: regions.id })
          .from(regions)
          .where(sql`lower(${regions.name}) = lower(${input.name}) AND ${regions.id} != ${id}`)
          .limit(1)
          .all()[0];

        if (collision) {
          throw new ConflictError(`Region "${input.name}" already exists`, 'REGION_EXISTS');
        }
      }

      const updateValues: Partial<typeof regions.$inferInsert> = {};
      if (input.name !== undefined) updateValues.name = input.name;
      if (input.isActive !== undefined) updateValues.isActive = input.isActive ? 1 : 0;

      const row =
        Object.keys(updateValues).length > 0
          ? tx.update(regions).set(updateValues).where(eq(regions.id, id)).returning().all()[0]
          : existing;

      let affectedEmployees = false;
      if (input.name !== undefined && input.name !== existing.name) {
        const empResult = tx
          .update(employees)
          .set({ cluster: input.name, updatedAt: now })
          .where(eq(employees.cluster, existing.name))
          .run();
        affectedEmployees = empResult.changes > 0;

        // Region-change check-ins reference the region by name.
        tx.update(attendance)
          .set({ checkedInRegion: input.name })
          .where(eq(attendance.checkedInRegion, existing.name))
          .run();

        if (affectedEmployees) {
          tx.insert(appMeta)
            .values({ key: 'last_roster_reload_at', value: now })
            .onConflictDoUpdate({
              target: appMeta.key,
              set: { value: now },
            })
            .run();
        }
      }

      recordAuditLog(tx, {
        action: 'REGION_UPDATED',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: {
          regionId: row.id,
          oldName: existing.name,
          newName: row.name,
          isActive: row.isActive === 1,
        },
        createdAt: now,
      });

      return { updated: toRegionRecord(row), renamedEmployees: affectedEmployees };
    });

    // Region names changed (or visibility toggled): rebuild every socket's rooms first so the
    // per-socket region lists below are computed from fresh assignments.
    emitters.refreshAccess();
    emitters.regionsUpdated({ regions: listRegions(db) });
    if (renamedEmployees) {
      emitters.rosterReloaded({ reason: 'import', syncedAt: now });
    }
    res.json({ region: updated });
  });

  router.delete('/:id', requireAuth, requireAdmin, (req, res) => {
    const id = parsePositiveIntId(req.params.id, 'region ID');
    const now = new Date().toISOString();

    db.transaction((tx) => {
      const existing = tx.select().from(regions).where(eq(regions.id, id)).limit(1).all()[0];
      if (!existing) {
        throw new NotFoundError('Region not found', 'REGION_NOT_FOUND');
      }

      // user_regions rows are removed by ON DELETE CASCADE.
      tx.delete(regions).where(eq(regions.id, id)).run();

      recordAuditLog(tx, {
        action: 'REGION_DELETED',
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        details: { regionId: existing.id, name: existing.name },
        createdAt: now,
      });
    });

    emitters.refreshAccess();
    emitters.regionsUpdated({ regions: listRegions(db) });
    res.json({ ok: true });
  });

  return router;
}
