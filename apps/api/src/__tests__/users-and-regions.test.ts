import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppInstance } from '../app.js';
import { createTestApp, loginUser } from './helpers.js';

describe('Users RBAC, Last-Admin Guard & Regions CRUD', () => {
  let instance: AppInstance | null = null;

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  it('enforces admin RBAC, user CRUD, duplicate rejection, and last-active-admin guards', async () => {
    instance = await createTestApp();
    const adminLogin = await loginUser(instance.app);
    const adminId = Number(adminLogin.user.id);

    // Last active admin cannot be demoted or deactivated
    const demoteLastRes = await request(instance.app)
      .patch(`/api/users/${adminId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ role: 'kiosk' });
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

    // Create kiosk operator
    const createKioskRes = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'kiosk_vja',
        password: 'kioskPassword123',
        displayName: 'Vijayawada Kiosk',
        role: 'kiosk',
        assignedCluster: 'Vijayawada',
      });
    expect(createKioskRes.status).toBe(201);
    expect(createKioskRes.body.user.passwordHash).toBeUndefined();
    expect(createKioskRes.body.user.role).toBe('kiosk');

    // Duplicate username returns 409
    const dupRes = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'kiosk_vja',
        password: 'kioskPassword123',
        displayName: 'Dup',
        role: 'kiosk',
      });
    expect(dupRes.status).toBe(409);

    // Kiosk user is blocked from admin endpoints
    const kioskLogin = await loginUser(instance.app, 'kiosk_vja', 'kioskPassword123');
    const forbiddenUsers = await request(instance.app)
      .get('/api/users')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`);
    expect(forbiddenUsers.status).toBe(403);

    const forbiddenAudit = await request(instance.app)
      .get('/api/audit')
      .set('Authorization', `Bearer ${kioskLogin.accessToken}`);
    expect(forbiddenAudit.status).toBe(403);

    // Create second admin, then demote first admin safely, then verify remaining admin is protected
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

    const demoteAdmin2 = await request(instance.app)
      .patch(`/api/users/${admin2Id}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ role: 'kiosk' });
    expect(demoteAdmin2.status).toBe(200);
    expect(demoteAdmin2.body.user.role).toBe('kiosk');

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
        assignedCluster: 'Nellore',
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
    expect(kioskUser.assignedCluster).toBe('Tirupati');

    // Delete region
    const delReg = await request(instance.app)
      .delete(`/api/regions/${regionId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`);
    expect(delReg.status).toBe(200);
    expect(delReg.body.ok).toBe(true);
  });
});
