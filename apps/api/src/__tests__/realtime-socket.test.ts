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

describe('Socket.IO Real-time Multi-Client Broadcasts', () => {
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

  it('rejects unauthenticated sockets and broadcasts attendance:updated across subscribed clients within 2s', async () => {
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

    // Create two kiosk users for Vijayawada and Nellore
    await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'vja_kiosk',
        password: 'password123',
        displayName: 'VJA Kiosk',
        role: 'kiosk',
        assignedCluster: 'Vijayawada',
      });

    await request(instance.app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .send({
        username: 'nlr_kiosk',
        password: 'password123',
        displayName: 'NLR Kiosk',
        role: 'kiosk',
        assignedCluster: 'Nellore',
      });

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

    const adminSocket = await connectSocket(port, adminLogin.accessToken);
    const vjaSocket = await connectSocket(port, vjaLogin.accessToken);
    const nlrSocket = await connectSocket(port, nlrLogin.accessToken);
    sockets.push(adminSocket, vjaSocket, nlrSocket);

    let nlrReceivedVjaEvent = false;
    nlrSocket.on('attendance:updated', () => {
      nlrReceivedVjaEvent = true;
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

    // Nellore kiosk switches to 'all' and receives subsequent update
    nlrSocket.emit('subscribe:all');
    await new Promise((r) => setTimeout(r, 50));

    const nlrPromise = waitForEvent<AttendanceUpdatedEvent>(nlrSocket, 'attendance:updated', 2000);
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

    const nlrEvent = await nlrPromise;
    expect(nlrEvent.employee.attendanceRecord?.version).toBe(2);
  });
});
