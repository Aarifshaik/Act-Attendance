import type { Server as HttpServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { Server as SocketIOServer } from 'socket.io';
import type {
  AttendanceUpdatedEvent,
  AuthUser,
  EmployeeCreatedEvent,
  EmployeeDeletedEvent,
  RegionsUpdatedEvent,
  RosterReloadedEvent,
} from '@markme/shared';
import type { AppEnv } from '../config/env.js';
import type { AppDatabase } from '../db/index.js';
import { toAuthUser } from '../db/mappers.js';
import { users } from '../db/schema.js';
import { verifyAccessToken } from '../middleware/auth.js';

export interface RealtimeEmitters {
  attendanceUpdated: (payload: AttendanceUpdatedEvent) => void;
  employeeCreated: (payload: EmployeeCreatedEvent) => void;
  employeeDeleted: (payload: EmployeeDeletedEvent) => void;
  rosterReloaded: (payload: RosterReloadedEvent) => void;
  regionsUpdated: (payload: RegionsUpdatedEvent) => void;
}

export interface SocketServerHandle {
  io: SocketIOServer;
  emitters: RealtimeEmitters;
}

export function createSocketServer(
  httpServer: HttpServer,
  db: AppDatabase,
  config: Pick<AppEnv, 'jwtAccessSecret' | 'corsOrigins'>
): SocketServerHandle {
  const io = new SocketIOServer(httpServer, {
    pingInterval: 20000,
    pingTimeout: 10000,
    transports: ['websocket', 'polling'],
    cors: {
      origin: config.corsOrigins,
      credentials: true,
    },
  });

  io.use((socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token
          : undefined;

      const headerAuth =
        typeof socket.handshake.headers?.authorization === 'string' &&
        socket.handshake.headers.authorization.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7).trim()
          : undefined;

      const token = authToken || headerAuth;
      if (!token) {
        next(new Error('Authentication token required'));
        return;
      }

      const payload = verifyAccessToken(token, config.jwtAccessSecret);
      const userId = Number(payload.sub);
      if (!Number.isInteger(userId) || userId <= 0) {
        next(new Error('Invalid token subject'));
        return;
      }

      const userRow = db.select().from(users).where(eq(users.id, userId)).limit(1).all()[0];
      if (!userRow || userRow.isActive !== 1) {
        next(new Error('Account inactive or not found'));
        return;
      }

      socket.data.user = toAuthUser(userRow);
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthUser;

    if (user.role === 'admin' || !user.assignedCluster) {
      socket.join('all');
    } else {
      socket.join(`region:${user.assignedCluster}`);
    }

    socket.on('subscribe:all', () => {
      for (const room of socket.rooms) {
        if (room.startsWith('region:')) {
          socket.leave(room);
        }
      }
      socket.join('all');
    });

    socket.on('subscribe:region', (cluster: unknown) => {
      if (typeof cluster !== 'string') return;
      const trimmed = cluster.trim();
      if (!trimmed) return;

      for (const room of socket.rooms) {
        if (room.startsWith('region:')) {
          socket.leave(room);
        }
      }

      if (user.role === 'kiosk' && socket.rooms.has('all')) {
        socket.leave('all');
      }

      socket.join(`region:${trimmed}`);
    });
  });

  const emitters: RealtimeEmitters = {
    attendanceUpdated: (payload) => {
      io.to('all').to(`region:${payload.cluster}`).emit('attendance:updated', payload);
    },
    employeeCreated: (payload) => {
      io.to('all').to(`region:${payload.cluster}`).emit('employee:created', payload);
    },
    employeeDeleted: (payload) => {
      io.to('all').to(`region:${payload.cluster}`).emit('employee:deleted', payload);
    },
    rosterReloaded: (payload) => {
      io.emit('roster:reloaded', payload);
    },
    regionsUpdated: (payload) => {
      io.emit('regions:updated', payload);
    },
  };

  return { io, emitters };
}
