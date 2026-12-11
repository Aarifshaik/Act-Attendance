import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppInstance } from '../app.js';
import { createTestApp, loginUser } from './helpers.js';

describe('Users RBAC, Multi-Region Enforcement, Last-Admin Guard & Regions CRUD', () => {
  let instance: AppInstance | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  it('enforces admin RBAC, multi-region kiosk validation, last-active-admin guards, and strict region access', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);
    const adminId = Number(adminLogin.user.id);

    // Seed two regions
    const vjaReg = await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Vijayawada' });
    const gntReg = await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Guntur' });
    const nlrReg = await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Nellore' });
    const vjaId = vjaReg.body.region.id as number;
    const gntId = gntReg.body.region.id as number;
    const nlrId = nlrReg.body.region.id as number;
    expect(nlrId).toBeGreaterThan(0);

    // Last active admin cannot be demoted or deactivated
    const demoteLastRes = await request(instance.app)
      .patch(`/api/users/${adminId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ role: 'kiosk', regionIds: [vjaId] });
    expect(demoteLastRes.status).toBe(400);
    expect(demoteLastRes.body.code).toBe('LAST_ADMIN_GUARD');

    const deactivateLastRes = await request(instance.app)
      .patch(`/api/users/${adminId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ isActive: false });
    expect(deactivateLastRes.status).toBe(400);
    expect(deactivateLastRes.body.code).toBe('LAST_ADMIN_GUARD');

    const selfDeleteRes = await request(instance.app)
      .delete(`/api/users/${adminId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(selfDeleteRes.status).toBe(400);
    expect(selfDeleteRes.body.code).toBe('SELF_DELETE_BLOCKED');

    // Kiosk user with 0 regions is rejected
    const missingRegionsRes = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'kiosk_empty',
        password: 'kioskPassword123',
        displayName: 'No Regions',
        role: 'kiosk',
        regionIds: [],
      });
    expect(missingRegionsRes.status).toBe(400);

    // Create multi-region kiosk operator (Vijayawada + Guntur)
    const createKioskRes = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'kiosk_vja_gnt',
        password: 'kioskPassword123',
        displayName: 'VJA & GNT Kiosk',
        role: 'kiosk',
        regionIds: [vjaId, gntId],
      });
    expect(createKioskRes.status).toBe(201);
    expect(createKioskRes.body.user.passwordHash).toBeUndefined();
    expect(createKioskRes.body.user.role).toBe('kiosk');
    expect(createKioskRes.body.user.assignedRegions).toEqual(['Guntur', 'Vijayawada']);
    expect(createKioskRes.body.user.assignedRegionIds.sort()).toEqual([vjaId, gntId].sort());

    // Cannot strip all regions from an existing kiosk user
    const clearRegionsRes = await request(instance.app)
      .patch(`/api/users/${createKioskRes.body.user.id}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ regionIds: [] });
    expect(clearRegionsRes.status).toBe(400);
    expect(clearRegionsRes.body.code).toBe('REGIONS_REQUIRED');

    // Duplicate username returns 409
    const dupRes = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'kiosk_vja_gnt',
        password: 'kioskPassword123',
        displayName: 'Dup',
        role: 'kiosk',
        regionIds: [vjaId],
      });
    expect(dupRes.status).toBe(409);

    // Seed one employee in each of Vijayawada, Guntur, and Nellore
    for (const [empId, name, cluster] of [
      ['E-VJA', 'Vja Emp', 'Vijayawada'],
      ['E-GNT', 'Gnt Emp', 'Guntur'],
      ['E-NLR', 'Nlr Emp', 'Nellore'],
    ]) {
      const r = await request(instance.app)
        .post('/api/employees/walk-in')
        .set('Authorization', `Bearer ${adminLogin.accessToken}`)
        .send({ empId, name, cluster });
      expect(r.status).toBe(201);
    }

    // Kiosk user is blocked from admin endpoints and restricted to Vijayawada & Guntur only
    const kioskLogin = await loginUser(instance.app, 'kiosk_vja_gnt', 'kioskPassword123');
    expect(kioskLogin.user.assignedRegions).toEqual(['Guntur', 'Vijayawada']);

    const forbiddenUsers = await request(instance.app)
      .get('/api/users')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`);
    expect(forbiddenUsers.status).toBe(403);

    const forbiddenAudit = await request(instance.app)
      .get('/api/audit')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`);
    expect(forbiddenAudit.status).toBe(403);

    const empListKiosk = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`);
    expect(empListKiosk.status).toBe(200);
    expect(empListKiosk.body.employees.map((e: { empId: string }) => e.empId).sort()).toEqual([
      'E-GNT',
      'E-VJA',
    ]);
    expect(empListKiosk.body.regions.map((r: { name: string }) => r.name)).toEqual([
      'Guntur',
      'Vijayawada',
    ]);

    // Asking for an unassigned region returns 403 on both /employees and /sync
    const forbiddenCluster = await request(instance.app)
      .get('/api/employees?cluster=Nellore')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`);
    expect(forbiddenCluster.status).toBe(403);
    expect(forbiddenCluster.body.code).toBe('REGION_FORBIDDEN');

    const forbiddenSync = await request(instance.app)
      .get('/api/sync?cluster=Nellore')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`);
    expect(forbiddenSync.status).toBe(403);

    // Kiosk cannot create a walk-in in an unassigned or brand-new region
    const forbiddenWalkIn = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`)
      .send({ empId: 'W-BAD', name: 'Wrong Region', cluster: 'Nellore' });
    expect(forbiddenWalkIn.status).toBe(403);

    const forbiddenNewRegionWalkIn = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`)
      .send({ empId: 'W-NEW', name: 'New Region', cluster: 'UnknownCity' });
    expect(forbiddenNewRegionWalkIn.status).toBe(403);

    // Kiosk CAN create a walk-in in its assigned region
    const allowedWalkIn = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`)
      .send({ empId: 'W-OK', name: 'Guntur Guest', cluster: 'Guntur' });
    expect(allowedWalkIn.status).toBe(201);

    // Create second admin; demoting without regionIds fails, with regionIds succeeds
    const createAdmin2Res = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'admin2',
        password: 'admin2Password123',
        displayName: 'Second Admin',
        role: 'admin',
      });
    expect(createAdmin2Res.status).toBe(201);
    const admin2Id = createAdmin2Res.body.user.id as number;

    const demoteWithoutRegions = await request(instance.app)
      .patch(`/api/users/${admin2Id}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ role: 'kiosk' });
    expect(demoteWithoutRegions.status).toBe(400);
    expect(demoteWithoutRegions.body.code).toBe('REGIONS_REQUIRED');

    const demoteAdmin2 = await request(instance.app)
      .patch(`/api/users/${admin2Id}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ role: 'kiosk', regionIds: [vjaId] });
    expect(demoteAdmin2.status).toBe(200);
    expect(demoteAdmin2.body.user.role).toBe('kiosk');
    expect(demoteAdmin2.body.user.assignedRegions).toEqual(['Vijayawada']);

    // Delete kiosk user works
    const deleteRes = await request(instance.app)
      .delete(`/api/users/${createKioskRes.body.user.id}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.ok).toBe(true);
  });

  it('creates, renames with employee & user propagation, and deletes regions', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);

    const createReg = await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Nellore' });
    expect(createReg.status).toBe(201);
    const regionId = createReg.body.region.id as number;

    // Case-insensitive duplicate blocked
    const dupReg = await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'nellore' });
    expect(dupReg.status).toBe(409);

    // Assign kiosk user & walk-in employee to Nellore
    const userRes = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'kiosk_nlr',
        password: 'password123',
        displayName: 'Nellore Kiosk',
        role: 'kiosk',
        regionIds: [regionId],
      });
    expect(userRes.status).toBe(201);

    const walkInRes = await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        empId: 'W-101',
        name: 'WalkIn Person',
        cluster: 'Nellore',
      });
    expect(walkInRes.status).toBe(201);

    // Rename Nellore -> Tirupati and verify propagation
    const patchReg = await request(instance.app)
      .patch(`/api/regions/${regionId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Tirupati' });
    expect(patchReg.status).toBe(200);
    expect(patchReg.body.region.name).toBe('Tirupati');

    const empList = await request(instance.app)
      .get('/api/employees')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(empList.body.employees[0].cluster).toBe('Tirupati');

    const usersList = await request(instance.app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    const kioskUser = usersList.body.users.find(
      (u: { username: string }) => u.username === 'kiosk_nlr'
    );
    expect(kioskUser.assignedRegions).toEqual(['Tirupati']);

    // Delete region
    const delReg = await request(instance.app)
      .delete(`/api/regions/${regionId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(delReg.status).toBe(200);
    expect(delReg.body.ok).toBe(true);
  });
});
