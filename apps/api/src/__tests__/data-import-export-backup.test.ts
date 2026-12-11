import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import readXlsxFile, { readSheet } from 'read-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import request, { type Response as SupertestResponse } from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppInstance } from '../app.js';
import { ImportPreviewCache } from '../services/importCache.js';
import { createTestApp, loginUser } from './helpers.js';

const WELCOME_LIST_CSV_BUFFER = Buffer.from(
  [
    'Emp ID,Employee Name,Cluster,Eligibility (Yes/No),Expected Count,Kid 1 Name,Kid 1 Age bracket,Kid 2 Name,Kid 2 Age bracket,Kid 3 Name,Kid 3 Age bracket,Final Eligible kids,0-3 Years,4-7 Years,8-14 Years,Above 14 Years',
    '15146,Chanti Babu,Visakhapatnam,Eligible,3,Anoop Prakash,8-14 Years,,,,,1,0,0,1,0',
    '15229,GVSRamakrishna,Vijayawada,Not Eligible,0,G Bhanu Teja,Above 14 Years,G Praneeth Sai Kumar,Above 14 Years,,,0,0,0,0,2',
    '15230,P Durga Bhavani,Vijayawada,Not Eligible,0,P Lakshmi Manasa,Above 14 Years,,,,,0,0,0,0,1',
    '15232,M Nagendra Rao,Vijayawada,Not Eligible,0,M Shamanth Babu,Above 14 Years,,,,,0,0,0,0,1',
  ].join('\r\n') + '\r\n',
  'utf8'
);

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

  it('imports Welcome List - 2026.csv, exports Excel/CSV safely, creates SQLite backup, and resets event', async () => {
    const dbFile = path.join(os.tmpdir(), `markme-test-${crypto.randomUUID()}.db`);
    tempFiles.push(dbFile);

    instance = await createTestApp(dbFile);
    const adminLogin = await loginUser(instance.app);

    // Template CSV & XLSX download match Welcome List - 2026 format
    const tplCsv = await request(instance.app)
      .get('/api/data/template?format=csv')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(tplCsv.status).toBe(200);
    expect(tplCsv.text).toContain(
      'Emp ID,Employee Name,Cluster,Eligibility (Yes/No),Expected Count,'
    );
    expect(tplCsv.text).toContain(
      'Final Eligible kids,0-3 Years,4-7 Years,8-14 Years,Above 14 Years'
    );

    const tplXlsx = await request(instance.app)
      .get('/api/data/template?format=xlsx')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .buffer(true)
      .parse(binaryParser);
    expect(tplXlsx.status).toBe(200);
    expect(Buffer.isBuffer(tplXlsx.body)).toBe(true);

    // Preview Welcome List - 2026.csv format
    const previewRes = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', WELCOME_LIST_CSV_BUFFER, 'Welcome List - 2026.csv');

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.totalRows).toBe(4);
    expect(previewRes.body.validRows).toBe(4);
    expect(previewRes.body.eligibleCount).toBe(1);
    expect(previewRes.body.ineligibleCount).toBe(3);
    expect(previewRes.body.errors).toEqual([]);
    expect(previewRes.body.detectedRegions.sort()).toEqual([
      'Vijayawada',
      'Visakhapatnam',
    ]);
    expect(previewRes.body.sampleRows[0]).toMatchObject({
      empId: '15146',
      name: 'Chanti Babu',
      cluster: 'Visakhapatnam',
      eligibility: 'Eligible',
      eligibleChildrenCount: 1,
      expectedCount: 3,
      kids: [{ name: 'Anoop Prakash', ageBracket: '8-14 Years' }],
    });
    expect(previewRes.body.sampleRows[1]).toMatchObject({
      empId: '15229',
      eligibility: 'Not Eligible',
      eligibleChildrenCount: 0,
      expectedCount: 0,
      kids: [
        { name: 'G Bhanu Teja', ageBracket: 'Above 14 Years' },
        { name: 'G Praneeth Sai Kumar', ageBracket: 'Above 14 Years' },
      ],
    });
    const previewId = previewRes.body.previewId as string;
    expect(previewId).toBeTruthy();

    // Commit import in replace mode
    const commitRes = await request(instance.app)
      .post('/api/data/import/commit')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ previewId, mode: 'replace' });

    expect(commitRes.status).toBe(200);
    expect(commitRes.body.importedCount).toBe(4);
    expect(commitRes.body.regionsAdded).toBe(2);
    expect(commitRes.body.addedRegions.sort()).toEqual([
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

    // Verify GET /api/employees returns all 4 rows & 2 regions
    const listRes = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.employees).toHaveLength(4);
    expect(listRes.body.regions).toHaveLength(2);

    // Add a walk-in with formula-injection payload in name to verify export sanitization (auto-adds Nellore region)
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
    expect(sheetNames).toContain('Region Changes');
    expect(sheetNames).toContain('Nellore');
    expect(sheetNames).toContain('Vijayawada');
    expect(sheetNames).toContain('Visakhapatnam');

    // Verify formula injection neutralized and Walk-In / Region Change columns present in Nellore sheet
    const nelloreRows = await readSheet(excelRes.body, 'Nellore');
    expect(nelloreRows[0]).toContain('Walk-In');
    expect(nelloreRows[0]).toContain('Region Change');
    expect(nelloreRows[0]).toContain('Checked-In Region');
    const injRow = nelloreRows.find((row) => row[0] === 'INJ-1');
    expect(injRow).toBeDefined();
    expect(injRow![1]).toBe("'=CMD(\"calc\")");
    expect(injRow![16]).toBe('Yes');
    expect(injRow![17]).toBe('No');

    // Filtered CSV export (both status=marked and status=present work)
    const csvRes = await request(instance.app)
      .get('/api/data/export/csv?cluster=Nellore&status=present')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('Walk-In,Region Change,Checked-In Region');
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
    expect(countRow.cnt).toBe(5);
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
    expect(afterAttReset.body.employees).toHaveLength(5);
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
    const hydReg = await request(instance.app)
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
        regionIds: [hydReg.body.region.id],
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

  it('selects matching sheet from multi-sheet .xlsx, rejects missing headers clearly, and flags incomplete rows', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    // 1. Multi-sheet workbook: Sheet 1 is an irrelevant summary, Sheet 2 has Welcome List - 2026 headers
    const multiSheetXlsx = await writeXlsxFile([
      {
        sheet: 'Summary',
        data: [
          ['Metric', 'Total'],
          ['Employees', 2],
        ],
      },
      {
        sheet: 'Welcome List',
        data: [
          [
            'Emp ID',
            'Employee Name',
            'Cluster',
            'Eligibility (Yes/No)',
            'Expected Count',
            'Kid 1 Name',
            'Kid 1 Age bracket',
            'Final Eligible kids',
          ],
          ['X-1', 'Alice', 'Hyderabad', 'Eligible', 3, 'Maya', '4-7 Years', 1],
          ['X-2', 'Bob', 'Hyderabad', 'Not Eligible', 0, 'Leo', 'Above 14 Years', 0],
          ['X-3', 'Missing Fields', 'Hyderabad', '', null, '', '', null],
        ],
      },
    ]).toBuffer();

    const previewRes = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', multiSheetXlsx, 'multi-sheet.xlsx');

    expect(previewRes.status).toBe(200);
    expect(previewRes.body.validRows).toBe(2);
    expect(previewRes.body.sampleRows[0].expectedCount).toBe(3);
    expect(previewRes.body.sampleRows[1].expectedCount).toBe(0);
    expect(previewRes.body.errors).toHaveLength(1);
    expect(previewRes.body.errors[0]).toContain('X-3');
    expect(previewRes.body.errors[0]).toContain('Eligibility (Yes/No) is required');
    expect(previewRes.body.errors[0]).toContain('Expected Count is required');
    expect(previewRes.body.errors[0]).toContain('Final Eligible kids is required');

    const commitRes = await request(instance.app)
      .post('/api/data/import/commit')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ previewId: previewRes.body.previewId, mode: 'merge' });
    expect(commitRes.status).toBe(200);
    expect(commitRes.body.importedCount).toBe(2);

    // 2. Workbook with NO sheet matching all required columns returns 400 with missing header details
    const missingHeaderXlsx = await writeXlsxFile([
      {
        sheet: 'PartialSheet',
        data: [
          ['Emp ID', 'Employee Name', 'Cluster'],
          ['X-9', 'Charlie', 'Nellore'],
        ],
      },
    ]).toBuffer();

    const missingHeaderRes = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', missingHeaderXlsx, 'bad-headers.xlsx');

    expect(missingHeaderRes.status).toBe(400);
    expect(missingHeaderRes.body.code).toBe('MISSING_REQUIRED_HEADERS');
    expect(missingHeaderRes.body.error).toContain('PartialSheet');
    expect(missingHeaderRes.body.error).toContain('Expected Count');
    expect(missingHeaderRes.body.error).toContain('Final Eligible kids');

    // 3. CSV missing required headers returns clear 400 error
    const badCsv = Buffer.from('Emp ID,Employee Name,Cluster\n100,Test,Nellore\n', 'utf8');
    const badCsvRes = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', badCsv, 'missing.csv');

    expect(badCsvRes.status).toBe(400);
    expect(badCsvRes.body.code).toBe('MISSING_REQUIRED_HEADERS');
    expect(badCsvRes.body.error).toContain('Eligibility (Yes/No)');
    expect(badCsvRes.body.error).toContain('Expected Count');
    expect(badCsvRes.body.error).toContain('Final Eligible kids');

    // ImportPreviewCache TTL expiration throws 410 Gone
    const cache = new ImportPreviewCache(1, 5);
    const saved = cache.save({ filename: 'f.csv', rows: [], detectedRegions: [] });
    await new Promise((r) => setTimeout(r, 15));
    expect(() => cache.consume(saved.previewId)).toThrow(/expired/i);
  });
});
