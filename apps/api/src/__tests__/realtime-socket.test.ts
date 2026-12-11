import { io as ioClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { AttendanceUpdatedEvent } from '@markme/shared';
import type { AppInstance } from '../app.js';
import { createTestApp, loginUser } from './helpers.js';

function connectSocket(port: number, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(`http://127.0.0.1:${port}`, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
    });

    const timeout = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Timed out waiting for socket connection'));
    }, 3000);

    socket.on('connect', () => {
      clearTimeout(timeout);
      resolve(socket);
    });

    socket.on('connect_error', (err) => {
      clearTimeout(timeout);
      socket.disconnect();
      reject(err);
    });
  });
}

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for event "${event}"`));
    }, timeoutMs);

    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Socket.IO Real-time Multi-Client Broadcasts & Strict Room Isolation', () => {
  let instance: AppInstance | null = null;
  const sockets: Socket[] = [];

  afterEach(async () => {
    for (const s of sockets) {
      s.disconnect();
    }
    sockets.length = 0;

    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  it('enforces server-derived region rooms, broadcasts REGION_CHANGE to both regions, and updates rooms on user edit', async () => {
    instance = await createTestApp();
    await new Promise<void>((resolve) => {
      instance!.server.listen(0, () => resolve());
    });
    const addr = instance.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Unexpected server address');
    }
    const port = addr.port;

    // Unauthenticated socket rejected
    await expect(connectSocket(port, 'invalid.jwt.token')).rejects.toThrow();

    const adminLogin = await loginUser(instance.app);

    const vjaReg = await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Vijayawada' });
    const nlrReg = await request(instance.app)
      .post('/api/regions')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ name: 'Nellore' });

    const vjaId = vjaReg.body.region.id as number;
    const nlrId = nlrReg.body.region.id as number;

    await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'vja_kiosk',
        password: 'password123',
        displayName: 'VJA Kiosk',
        role: 'kiosk',
        regionIds: [vjaId],
      });

    const nlrUserRes = await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'nlr_kiosk',
        password: 'password123',
        displayName: 'NLR Kiosk',
        role: 'kiosk',
        regionIds: [nlrId],
      });
    const nlrUserId = nlrUserRes.body.user.id as number;

    const vjaLogin = await loginUser(instance.app, 'vja_kiosk', 'password123');
    const nlrLogin = await loginUser(instance.app, 'nlr_kiosk', 'password123');

    // Create walk-in employee in Vijayawada
    await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        empId: 'EMP-RT-1',
        name: 'Realtime User',
        cluster: 'Vijayawada',
      });

    // Create another employee in Nellore to test REGION_CHANGE broadcast
    await request(instance.app)
      .post('/api/employees/walk-in')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        empId: 'EMP-NLR-RT',
        name: 'Nellore Guest',
        cluster: 'Nellore',
      });

    const adminSocket = await connectSocket(port, adminLogin.accessToken);
    const vjaSocket = await connectSocket(port, vjaLogin.accessToken);
    const nlrSocket = await connectSocket(port, nlrLogin.accessToken);
    sockets.push(adminSocket, vjaSocket, nlrSocket);

    let nlrReceivedVjaEvent = false;
    nlrSocket.on('attendance:updated', (payload) => {
      if (payload.empId === 'EMP-RT-1') {
        nlrReceivedVjaEvent = true;
      }
    });

    const adminPromise = waitForEvent<AttendanceUpdatedEvent>(adminSocket, 'attendance:updated', 2000);
    const vjaPromise = waitForEvent<AttendanceUpdatedEvent>(vjaSocket, 'attendance:updated', 2000);

    const markRes = await request(instance.app)
      .put('/api/attendance/EMP-RT-1')
      .set('Authorization', `Bearer ${vjaLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
      });

    expect(markRes.status).toBe(200);

    const [adminEvent, vjaEvent] = await Promise.all([adminPromise, vjaPromise]);
    expect(adminEvent.empId).toBe('EMP-RT-1');
    expect(adminEvent.cluster).toBe('Vijayawada');
    expect(adminEvent.employee.attendanceRecord?.version).toBe(1);

    expect(vjaEvent.empId).toBe('EMP-RT-1');
    expect(nlrReceivedVjaEvent).toBe(false);

    // REGION_CHANGE check-in at Vijayawada for a Nellore employee notifies BOTH Vijayawada and Nellore
    const vjaGuestPromise = waitForEvent<AttendanceUpdatedEvent>(vjaSocket, 'attendance:updated', 2000);
    const nlrGuestPromise = waitForEvent<AttendanceUpdatedEvent>(nlrSocket, 'attendance:updated', 2000);

    const guestRes = await request(instance.app)
      .put('/api/attendance/EMP-NLR-RT')
      .set('Authorization', `Bearer ${vjaLogin.accessToken}`)
      .send({
        employee: true,
        spouse: false,
        kid1: false,
        kid2: false,
        kid3: false,
        kidNames: {},
        others: [],
      });
    expect(guestRes.status).toBe(200);

    const [vjaGuestEvent, nlrGuestEvent] = await Promise.all([vjaGuestPromise, nlrGuestPromise]);
    expect(vjaGuestEvent.employee.attendanceRecord?.regionChange).toBe(true);
    expect(nlrGuestEvent.employee.attendanceRecord?.regionChange).toBe(true);
    expect(nlrGuestEvent.employee.attendanceRecord?.checkedInRegion).toBe('Vijayawada');

    // Admin adds Vijayawada to nlr_kiosk -> socket receives access:changed and now receives Vijayawada events
    const accessChangedPromise = waitForEvent<void>(nlrSocket, 'access:changed', 2000);
    await request(instance.app)
      .patch(`/api/users/${nlrUserId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ regionIds: [nlrId, vjaId] });
    await accessChangedPromise;

    const nlrVjaPromise = waitForEvent<AttendanceUpdatedEvent>(nlrSocket, 'attendance:updated', 2000);
    await request(instance.app)
      .put('/api/attendance/EMP-RT-1')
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

    const nlrVjaEvent = await nlrVjaPromise;
    expect(nlrVjaEvent.employee.attendanceRecord?.version).toBe(2);

    // Deactivating nlr_kiosk disconnects its live socket
    const disconnectPromise = new Promise<void>((resolve) => {
      nlrSocket.once('disconnect', () => resolve());
    });
    await request(instance.app)
      .patch(`/api/users/${nlrUserId}`)
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({ isActive: false });
    await disconnectPromise;
  });
});
