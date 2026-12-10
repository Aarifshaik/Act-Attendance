import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import readXlsxFile, { readSheet } from 'read-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import request, { type Response as SupertestResponse } from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppInstance } from '../app.js';
import { ImportPreviewCache } from '../services/importCache.js';
import { createTestApp, loginUser } from './helpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_CSV_PATH = path.resolve(__dirname, '../../../../data/sample-employees.csv');

function binaryParser(
  res: SupertestResponse,
  callback: (err: Error | null, data: Buffer) => void
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });
  res.on('end', () => callback(null, Buffer.concat(chunks)));
  res.on('error', (err: Error) => callback(err, Buffer.alloc(0)));
}

describe('Data Import, Multi-Sheet Excel/CSV Export, SQLite Backup & Reset', () => {
  let instance: AppInstance | null = null;
  const tempFiles: string[] = [];

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
    for (const filePath of tempFiles) {
      fs.rmSync(filePath, { force: true });
      fs.rmSync(`${filePath}-wal`, { force: true });
      fs.rmSync(`${filePath}-shm`, { force: true });
    }
    tempFiles.length = 0;
  });

  it('imports sample-employees.csv (1,095 rows, 3 regions), exports Excel/CSV safely, creates SQLite backup, and resets event', async () => {
    const dbFile = path.join(os.tmpdir(), `markme-test-${crypto.randomUUID()}.db`);
    tempFiles.push(dbFile);

    instance = await createTestApp(dbFile);
    const adminLogin = await loginUser(instance.app);

    // Template CSV & XLSX download
    const tplCsv = await request(instance.app)
      .get('/api/data/template?format=csv')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(tplCsv.status).toBe(200);
    expect(tplCsv.text).toContain('Emp-ID,Employee-Name,Cluster(Location)');

    const tplXlsx = await request(instance.app)
      .get('/api/data/template?format=xlsx')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .buffer(true)
      .parse(binaryParser);
    expect(tplXlsx.status).toBe(200);
    expect(Buffer.isBuffer(tplXlsx.body)).toBe(true);

    // Preview sample-employees.csv
    const previewRes = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', SAMPLE_CSV_PATH);

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.totalRows).toBe(1095);
    expect(previewRes.body.validRows).toBe(1095);
    expect(previewRes.body.errors).toEqual([]);
    expect(previewRes.body.detectedRegions.sort()).toEqual([
      'Nellore',
      'Vijayawada',
      'Visakhapatnam',
    ]);
    const previewId = previewRes.body.previewId as string;
    expect(previewId).toBeTruthy();

    // Commit import in replace mode
    const commitRes = await request(instance.app)
      .post('/api/data/import/commit')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ previewId, mode: 'replace' });

    expect(commitRes.status).toBe(200);
    expect(commitRes.body.importedCount).toBe(1095);
    expect(commitRes.body.regionsAdded).toBe(3);
    expect(commitRes.body.addedRegions.sort()).toEqual([
      'Nellore',
      'Vijayawada',
      'Visakhapatnam',
    ]);
    expect(commitRes.body.mode).toBe('replace');

    // Re-using consumed preview returns 404
    const reusePreview = await request(instance.app)
      .post('/api/data/import/commit')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ previewId, mode: 'merge' });
    expect(reusePreview.status).toBe(404);

    // Verify GET /api/employees returns all 1,095 rows & 3 regions
    const listRes = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.employees).toHaveLength(1095);
    expect(listRes.body.regions).toHaveLength(3);

    // Add a walk-in with formula-injection payload in name to verify export sanitization
    await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        empId: 'INJ-1',
        name: '=CMD("calc")',
        cluster: 'Nellore',
      });

    await request(instance.app)
      .put('/api/attendance/INJ-1')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [{ name: '@SUM(A1:A2)', relation: '+Friend', age: 29 }],
      });

    // Multi-sheet Excel export
    const excelRes = await request(instance.app)
      .get('/api/data/export/excel')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .buffer(true)
      .parse(binaryParser);

    expect(excelRes.status).toBe(200);
    const sheets = await readXlsxFile(excelRes.body);
    const sheetNames = sheets.map((s) => s.sheet);
    expect(sheetNames).toContain('Summary');
    expect(sheetNames).toContain('All Attendance');
    expect(sheetNames).toContain('Nellore');
    expect(sheetNames).toContain('Vijayawada');
    expect(sheetNames).toContain('Visakhapatnam');

    // Verify formula injection neutralized in Nellore sheet
    const nelloreRows = await readSheet(excelRes.body, 'Nellore');
    const injRow = nelloreRows.find((row) => row[0] === 'INJ-1');
    expect(injRow).toBeDefined();
    expect(injRow![1]).toBe("'=CMD(\"calc\")");

    // Filtered CSV export (both status=marked and status=present work)
    const csvRes = await request(instance.app)
      .get('/api/data/export/csv?cluster=Nellore&status=present')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain("'=CMD(\"\"calc\"\")");
    expect(csvRes.text).toContain("'@SUM(A1:A2) (+Friend, Age 29)");
    // Only the 1 marked employee in Nellore + header row
    expect(csvRes.text.trim().split(/\r?\n/)).toHaveLength(2);

    // Live SQLite backup
    const backupRes = await request(instance.app)
      .get('/api/data/backup')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .buffer(true)
      .parse(binaryParser);

    expect(backupRes.status).toBe(200);
    const backupBuf = backupRes.body as Buffer;
    expect(backupBuf.subarray(0, 15).toString('utf8')).toBe('SQLite format 3');

    const verifyBackupFile = path.join(os.tmpdir(), `markme-verify-${crypto.randomUUID()}.db`);
    tempFiles.push(verifyBackupFile);
    fs.writeFileSync(verifyBackupFile, backupBuf);

    const backupDb = new Database(verifyBackupFile, { readonly: true });
    const countRow = backupDb.prepare('SELECT COUNT(*) AS cnt FROM employees').get() as {
      cnt: number;
    };
    expect(countRow.cnt).toBe(1096);
    backupDb.close();

    // Reset attendance_only preserves employees
    const resetAttRes = await request(instance.app)
      .post('/api/data/reset')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ mode: 'attendance_only', confirmation: 'RESET' });
    expect(resetAttRes.status).toBe(200);

    const afterAttReset = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(afterAttReset.body.employees).toHaveLength(1096);
    const injEmp = afterAttReset.body.employees.find(
      (e: { empId: string }) => e.empId === 'INJ-1'
    );
    expect(injEmp.attendanceRecord).toBeNull();

    // Reset full_event wipes everything (employees, attendance, regions, users, audit logs) and reseeds default admin
    const resetFullRes = await request(instance.app)
      .post('/api/data/reset')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ mode: 'full_event', confirmation: 'RESET' });
    expect(resetFullRes.status).toBe(200);
    expect(resetFullRes.body.requiresRelogin).toBe(true);

    // Old admin token is invalidated after full reset
    const oldTokenCheck = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(oldTokenCheck.status).toBe(401);

    // Default admin is reseeded and can sign in; employees, regions, and audit logs are empty
    const reseededAdmin = await loginUser(instance.app);
    const afterFullReset = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${reseededAdmin.accessToken}`);
    expect(afterFullReset.body.employees).toHaveLength(0);
    expect(afterFullReset.body.regions).toHaveLength(0);

    const auditAfterFullReset = await request(instance.app)
      .get('/api/audit')
      .set('Authorization', `Bearer ${reseededAdmin.accessToken}`);
    expect(auditAfterFullReset.body.logs).toHaveLength(0);
  });

  it('supports selective coupled reset targets (employees, kioskUsersAndRegions, auditLogs, everything)', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    // Create region, kiosk user, extra admin, walk-in employee, and attendance
    await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Hyderabad' });

    await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'kiosk_hyd',
        password: 'password123',
        displayName: 'Hyd Kiosk',
        role: 'kiosk',
        assignedCluster: 'Hyderabad',
      });

    await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'admin_extra',
        password: 'password123',
        displayName: 'Extra Admin',
        role: 'admin',
      });

    await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ empId: 'W-77', name: 'WalkIn 77', cluster: 'Hyderabad' });

    await request(instance.app)
      .put('/api/attendance/W-77')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
      });

    // 1. Reset kioskUsersAndRegions -> cascades to employees + attendance, deletes kiosk user & regions, keeps admins
    const resetKioskRegions = await request(instance.app)
      .post('/api/data/reset')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        targets: { kioskUsersAndRegions: true },
        confirmation: 'RESET',
      });
    expect(resetKioskRegions.status).toBe(200);
    expect(resetKioskRegions.body.requiresRelogin).toBe(false);
    expect(resetKioskRegions.body.targets).toEqual({
      attendance: true,
      employees: true,
      kioskUsersAndRegions: true,
      auditLogs: false,
      everything: false,
    });

    const empAfter = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(empAfter.body.employees).toHaveLength(0);
    expect(empAfter.body.regions).toHaveLength(0);

    const usersAfter = await request(instance.app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(usersAfter.body.users.map((u: { username: string }) => u.username)).toEqual([
      'admin',
      'admin_extra',
    ]);

    // 2. Complete reset (everything: true) -> wipes extra admin & audit logs, reseeds default admin
    const resetEverything = await request(instance.app)
      .post('/api/data/reset')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        targets: { everything: true },
        confirmation: 'RESET',
      });
    expect(resetEverything.status).toBe(200);
    expect(resetEverything.body.requiresRelogin).toBe(true);

    const reseeded = await loginUser(instance.app);
    const usersFinal = await request(instance.app)
      .get('/api/users')
      .set('Authorization', `Bearer ${reseeded.accessToken}`);
    expect(usersFinal.body.users.map((u: { username: string }) => u.username)).toEqual(['admin']);

    const auditFinal = await request(instance.app)
      .get('/api/audit')
      .set('Authorization', `Bearer ${reseeded.accessToken}`);
    expect(auditFinal.body.logs).toHaveLength(0);
  });

  it('imports .xlsx workbooks with flexible headers and Expected-Count override, and expires stale previews', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    const xlsxBuf = await writeXlsxFile(
      [
        [
          'Employee ID',
          'Employee Name',
          'Region',
          'Eligibility',
          'Eligible Children',
          'Expected Count',
          'Kid 1 Name',
          'Kid 1 Age',
        ],
        ['X-1', 'Alice', 'Hyderabad', 'Yes', 1, 5, 'Maya', '4-7 Years'],
        ['X-2', 'Bob', 'Hyderabad', 'Eligible', 2, null, 'Leo', '8-14 Years'],
      ],
      { sheet: 'Sheet1' }
    ).toBuffer();

    const previewRes = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', xlsxBuf, 'roster.xlsx');

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.validRows).toBe(2);
    expect(previewRes.body.sampleRows[0].expectedCount).toBe(5);
    expect(previewRes.body.sampleRows[1].expectedCount).toBe(4);

    const commitRes = await request(instance.app)
      .post('/api/data/import/commit')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ previewId: previewRes.body.previewId, mode: 'merge' });
    expect(commitRes.status).toBe(200);
    expect(commitRes.body.importedCount).toBe(2);

    // ImportPreviewCache TTL expiration throws 410 Gone
    const cache = new ImportPreviewCache(1, 5);
    const saved = cache.save({ filename: 'f.csv', rows: [], detectedRegions: [] });
    await new Promise((r) => setTimeout(r, 15));
    expect(() => cache.consume(saved.previewId)).toThrow(/expired/i);
  });
});
