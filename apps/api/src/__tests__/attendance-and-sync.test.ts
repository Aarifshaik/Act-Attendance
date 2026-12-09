import request from 'supertest';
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

  it('handles walk-ins, attendance saving, token/badge deltas, kid name sync, and 409 conflict/overwrite', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    // Create eligible walk-in with 1 pre-registered eligible child and 1 blank child slot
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

    // Duplicate walk-in returns 409
    const dupWalkIn = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        empId: 'EMP-9001',
        name: 'Ravi Kumar',
        cluster: 'Vijayawada',
      });
    expect(dupWalkIn.status).toBe(409);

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

    // Mark attendance: employee + spouse + kid1 (Aarav) + new kid2 (Diya)
    const mark1 = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: true,
        kid1: true,
        kid2: true,
        kid3: false,
        kidNames: { kid1: 'Aarav', kid2: 'Diya' },
        others: [{ name: 'Grandma', relation: 'Mother' }],
        expectedVersion: null,
      });

    expect(mark1.status).toBe(200);
    expect(mark1.body.employee.attendanceRecord.version).toBe(1);
    expect(mark1.body.tokenBadgeDelta).toEqual({
      tokens: { type: 'issue', count: 5 },
      badges: { type: 'issue', count: 1 },
    });
    // Kid 2 name synced back to employee master kids array
    expect(mark1.body.employee.kids[1].name).toBe('Diya');

    // Update with matching expectedVersion=1 -> version=2, collect 1 token (remove others)
    const mark2 = await request(instance.app)
      .put('/api/attendance/EMP-9001')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        employee: true,
        spouse: true,
        kid1: true,
        kid2: true,
        kid3: false,
        kidNames: { kid1: 'Aarav', kid2: 'Diya' },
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
});
