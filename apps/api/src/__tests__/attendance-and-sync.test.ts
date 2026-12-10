import request from 'supertest';
import writeXlsxFile from 'write-excel-file/node';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppInstance } from '../app.js';
import { createTestApp, loginUser } from './helpers.js';

describe('Walk-ins, Attendance Versioning, Kid Sync & Incremental Sync', () => {
  let instance: AppInstance | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  it('enforces walk-ins as Not Eligible, saves others age, handles attendance versioning and 409 conflict/overwrite', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    // Even if eligibility/counts are passed in request body, walk-ins are always Not Eligible with 0 kids/expectedCount
    const walkInRes = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        empId: 'EMP-9001',
        name: 'Ravi Kumar',
        cluster: 'Vijayawada',
        eligibility: 'Eligible',
        eligibleChildrenCount: 1,
        expectedCount: 3,
        kids: [{ name: 'Aarav', ageBracket: '8-14 Years' }],
      });

    expect(walkInRes.status).toBe(201);
    expect(walkInRes.body.employee.isWalkIn).toBe(true);
    expect(walkInRes.body.employee.eligibility).toBe('Not Eligible');
    expect(walkInRes.body.employee.eligibleChildrenCount).toBe(0);
    expect(walkInRes.body.employee.expectedCount).toBe(0);
    expect(walkInRes.body.employee.kids).toEqual([]);

    // Duplicate walk-in returns 409 (case-insensitive) with existing employee payload
    const dupWalkIn = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        empId: 'emp-9001',
        name: 'Ravi Kumar',
        cluster: 'Vijayawada',
      });
    expect(dupWalkIn.status).toBe(409);
    expect(dupWalkIn.body.code).toBe('EMPLOYEE_EXISTS');
    expect(dupWalkIn.body.employee.empId).toBe('EMP-9001');

    // Lookup endpoint finds existing employee case-insensitively and returns null for unknown ID
    const lookupFound = await request(instance.app)
      .get('/api/employees/lookup/emp-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(lookupFound.status).toBe(200);
    expect(lookupFound.body.employee.empId).toBe('EMP-9001');

    const lookupMissing = await request(instance.app)
      .get('/api/employees/lookup/UNKNOWN-999')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(lookupMissing.status).toBe(200);
    expect(lookupMissing.body.employee).toBeNull();

    // Validation error when kid1 is marked without name
    const invalidAtt = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: true,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
      });
    expect(invalidAtt.status).toBe(400);

    // Rejects walk-in if only kid1 is marked (children must go under Others)
    const onlyKidWalkIn = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: false,
        spouse: false,
        kid1: true,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Aarav' },
        others: [],
      });
    expect(onlyKidWalkIn.status).toBe(400);

    // Mark walk-in attendance: employee + spouse + others (with age) + stray kid1 gets cleared by backend
    const mark1 = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: true,
        kid1: true,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Aarav' },
        others: [{ name: 'Grandma', relation: 'Mother', age: 62 }],
        expectedVersion: null,
      });

    expect(mark1.status).toBe(200);
    expect(mark1.body.employee.attendanceRecord.version).toBe(1);
    expect(mark1.body.employee.attendanceRecord.kid1).toBe(false);
    expect(mark1.body.employee.attendanceRecord.others).toEqual([
      { name: 'Grandma', relation: 'Mother', age: 62 },
    ]);
    expect(mark1.body.tokenBadgeDelta).toEqual({
      tokens: { type: 'issue', count: 3 },
      badges: { type: 'nochange', count: 0 },
    });
    // Walk-in kids array stays empty
    expect(mark1.body.employee.kids).toEqual([]);

    // Update with matching expectedVersion=1 -> version=2, collect 1 token (remove others)
    const mark2 = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: true,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
        expectedVersion: 1,
      });

    expect(mark2.status).toBe(200);
    expect(mark2.body.employee.attendanceRecord.version).toBe(2);
    expect(mark2.body.tokenBadgeDelta).toEqual({
      tokens: { type: 'collect', count: 1 },
      badges: { type: 'nochange', count: 0 },
    });

    // Stale expectedVersion=1 triggers 409 Conflict with latest record
    const conflictRes = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
        expectedVersion: 1,
      });

    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe('VERSION_CONFLICT');
    expect(conflictRes.body.latest.attendanceRecord.version).toBe(2);

    // forceOverwrite=true overrides stale expectedVersion
    const forceRes = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
        expectedVersion: 1,
        forceOverwrite: true,
      });

    expect(forceRes.status).toBe(200);
    expect(forceRes.body.employee.attendanceRecord.version).toBe(3);

    // Incremental sync checks
    const initialSync = await request(instance.app)
      .get('/api/sync')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(initialSync.status).toBe(200);
    expect(initialSync.body.fullReloadRequired).toBe(true);
    expect(initialSync.body.employees).toHaveLength(1);

    const futureSince = new Date(Date.now() + 60_000).toISOString();
    const deltaEmptySync = await request(instance.app)
      .get(`/api/sync?since=${encodeURIComponent(futureSince)}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(deltaEmptySync.status).toBe(200);
    expect(deltaEmptySync.body.fullReloadRequired).toBe(false);
    expect(deltaEmptySync.body.employees).toHaveLength(0);

    const pastSince = new Date(Date.now() - 60_000).toISOString();
    const deltaMatchSync = await request(instance.app)
      .get(`/api/sync?since=${encodeURIComponent(pastSince)}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(deltaMatchSync.status).toBe(200);
    expect(deltaMatchSync.body.fullReloadRequired).toBe(false);
    expect(deltaMatchSync.body.employees).toHaveLength(1);

    // Audit log captured actions
    const auditRes = await request(instance.app)
      .get('/api/audit?limit=10')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(auditRes.status).toBe(200);
    const actions = auditRes.body.logs.map((l: { action: string }) => l.action);
    expect(actions).toContain('MARKED');
    expect(actions).toContain('UPDATED');
    expect(actions).toContain('WALK_IN_CREATED');

    // Admin PATCH and DELETE employee
    const patchEmp = await request(instance.app)
      .patch('/api/employees/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Ravi Kumar Updated', expectedCount: 4 });
    expect(patchEmp.status).toBe(200);
    expect(patchEmp.body.employee.name).toBe('Ravi Kumar Updated');
    expect(patchEmp.body.employee.expectedCount).toBe(4);

    const delEmp = await request(instance.app)
      .delete('/api/employees/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(delEmp.status).toBe(200);
    expect(delEmp.body.ok).toBe(true);
  });

  it('caps Kids Tokens (Snacks + Wrist Bands) at eligibleChildrenCount even when 3rd child is in Child 3 or Others', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    const xlsxBuf = await writeXlsxFile(
      [
        [
          'Emp-ID',
          'Employee-Name',
          'Cluster(Location)',
          'Eligibility (Yes/No)',
          'Eligible-Children-Count',
          'Expected-Count',
          'Kid-1-Name',
          'Kid-1-Age-bracket',
          'Kid-2-Name',
          'Kid-2-Age-bracket',
        ],
        [
          'E-2001',
          'Priya Sharma',
          'Vijayawada',
          'Eligible',
          2,
          4,
          'Aarav',
          '4-7 Years',
          'Diya',
          '8-14 Years',
        ],
      ],
      { sheet: 'Sheet1' }
    ).toBuffer();

    const preview = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', xlsxBuf, 'eligible.xlsx');
    expect(preview.status).toBe(200);

    const commit = await request(instance.app)
      .post('/api/data/import/commit')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ previewId: preview.body.previewId, mode: 'replace' });
    expect(commit.status).toBe(200);

    // Employee brings 3 children in kid1..kid3 + 4th child in Others with age=5
    // -> Lunch Tokens = 6, Kids Tokens (badges) capped at 2
    const markRes = await request(instance.app)
      .put('/api/attendance/E-2001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: true,
        kid1: true,
        kid2: true,
        kid3: true,
        kidNames: { kid1: 'Aarav', kid2: 'Diya', kid3: 'Third Kid' },
        others: [{ name: 'Fourth Kid', relation: 'Child', age: 5 }],
        expectedVersion: null,
      });

    expect(markRes.status).toBe(200);
    expect(markRes.body.tokenBadgeDelta).toEqual({
      tokens: { type: 'issue', count: 6 },
      badges: { type: 'issue', count: 2 },
    });
    expect(markRes.body.employee.kids[2].name).toBe('Third Kid');
    expect(markRes.body.employee.attendanceRecord.others).toEqual([
      { name: 'Fourth Kid', relation: 'Child', age: 5 },
    ]);

    // Reduce to employee + 1 eligible child -> Take 4 Lunch Tokens, Take 1 Kids Token (Snacks + Wrist Band)
    const reduceRes = await request(instance.app)
      .put('/api/attendance/E-2001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: true,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Aarav', kid2: 'Diya', kid3: 'Third Kid' },
        others: [],
        expectedVersion: 1,
      });

    expect(reduceRes.status).toBe(200);
    expect(reduceRes.body.tokenBadgeDelta).toEqual({
      tokens: { type: 'collect', count: 4 },
      badges: { type: 'collect', count: 1 },
    });
  });

  it('keeps children hidden/cleared and issues 0 Kids Tokens when master kids metadata exists but eligibleChildrenCount is 0', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    const xlsxBuf = await writeXlsxFile(
      [
        [
          'Emp-ID',
          'Employee-Name',
          'Cluster(Location)',
          'Eligibility (Yes/No)',
          'Eligible-Children-Count',
          'Expected-Count',
          'Kid-1-Name',
          'Kid-1-Age-bracket',
        ],
        ['E-3001', 'Kiran Rao', 'Nellore', 'Eligible', 0, 2, 'Maya', '4-7 Years'],
      ],
      { sheet: 'Sheet1' }
    ).toBuffer();

    const preview = await request(instance.app)
      .post('/api/data/import/preview')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .attach('file', xlsxBuf, 'zero-kids.xlsx');
    expect(preview.status).toBe(200);

    const commit = await request(instance.app)
      .post('/api/data/import/commit')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ previewId: preview.body.previewId, mode: 'replace' });
    expect(commit.status).toBe(200);

    // Lookup and duplicate walk-in check against master roster employee E-3001
    const walkInCollision = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ empId: 'e-3001', name: 'Kiran Rao', cluster: 'Nellore' });
    expect(walkInCollision.status).toBe(409);
    expect(walkInCollision.body.code).toBe('EMPLOYEE_EXISTS');
    expect(walkInCollision.body.employee.empId).toBe('E-3001');

    // Validation error when others is missing relation or age
    const invalidOthersMissingAge = await request(instance.app)
      .put('/api/attendance/E-3001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [{ name: 'Maya', relation: '' }],
        expectedVersion: null,
      });
    expect(invalidOthersMissingAge.status).toBe(400);
    expect(invalidOthersMissingAge.body.code).toBe('VALIDATION_ERROR');

    // Marking attendance clears kid1 and issues Lunch Tokens only (0 Kids Tokens)
    const markRes = await request(instance.app)
      .put('/api/attendance/E-3001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: true,
        kid2: false,
        kid3: false,
        kidNames: { kid1: 'Maya' },
        others: [{ name: 'Maya', relation: 'Child', age: 6 }],
        expectedVersion: null,
      });

    expect(markRes.status).toBe(200);
    expect(markRes.body.employee.attendanceRecord.kid1).toBe(false);
    expect(markRes.body.employee.kids).toEqual([{ name: 'Maya', ageBracket: '4-7 Years' }]);
    expect(markRes.body.tokenBadgeDelta).toEqual({
      tokens: { type: 'issue', count: 2 },
      badges: { type: 'nochange', count: 0 },
    });
  });
});
