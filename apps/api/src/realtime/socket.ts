import type { Server as HttpServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { Server as SocketIOServer, type Socket } from 'socket.io';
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
import { users } from '../db/schema.js';
import { verifyAccessToken } from '../middleware/auth.js';
import { buildAuthUser } from '../services/userRegions.js';

export interface RealtimeEmitters {
  /** Sent to admins, the employee's home region and (for region-change check-ins) the check-in region. */
  attendanceUpdated: (payload: AttendanceUpdatedEvent) => void;
  employeeCreated: (payload: EmployeeCreatedEvent) => void;
  /** `extraRegions` are additional region rooms (e.g. a region-change check-in region) that held the row. */
  employeeDeleted: (payload: EmployeeDeletedEvent, extraRegions?: string[]) => void;
  /** Row stays in the database but is no longer visible to kiosks of these regions. */
  employeeRemoved: (empId: string, regions: string[]) => void;
  rosterReloaded: (payload: RosterReloadedEvent) => void;
  /** Each client receives only the regions it may access. */
  regionsUpdated: (payload: RegionsUpdatedEvent) => void;
  /**
   * Re-evaluates connected sockets after users/regions change: rooms are rebuilt from the DB,
   * sockets of deactivated/deleted users are dropped. Pass user ids to limit the refresh.
   */
  refreshAccess: (userIds?: number[]) => void;
}

export interface SocketServerHandle {
  io: SocketIOServer;
  emitters: RealtimeEmitters;
}

const regionRoom = (name: string) => `region:${name}`;

function applyRooms(socket: Socket, user: AuthUser): void {
  for (const room of socket.rooms) {
    if (room === 'all' || room.startsWith('region:')) {
      socket.leave(room);
    }
  }

  if (user.role === 'admin') {
    socket.join('all');
    return;
  }

  // Rooms are derived exclusively from server-side assignments; clients cannot subscribe themselves.
  for (const region of user.assignedRegions) {
    socket.join(regionRoom(region));
  }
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

      socket.data.user = buildAuthUser(db, userRow);
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthUser;
    socket.join(`user:${user.id}`);
    applyRooms(socket, user);
  });

  const emitters: RealtimeEmitters = {
    attendanceUpdated: (payload) => {
      const rooms = new Set<string>(['all', regionRoom(payload.cluster)]);
      const checkedIn = payload.employee.attendanceRecord?.checkedInRegion;
      if (checkedIn) rooms.add(regionRoom(checkedIn));
      io.to([...rooms]).emit('attendance:updated', payload);
    },
    employeeCreated: (payload) => {
      io.to('all').to(regionRoom(payload.cluster)).emit('employee:created', payload);
    },
    employeeDeleted: (payload, extraRegions = []) => {
      const rooms = new Set<string>(['all', regionRoom(payload.cluster)]);
      for (const region of extraRegions) rooms.add(regionRoom(region));
      io.to([...rooms]).emit('employee:deleted', payload);
    },
    employeeRemoved: (empId, regions) => {
      if (regions.length === 0) return;
      io.to(regions.map(regionRoom)).emit('employee:removed', { empId });
    },
    rosterReloaded: (payload) => {
      io.emit('roster:reloaded', payload);
    },
    regionsUpdated: (payload) => {
      for (const socket of io.sockets.sockets.values()) {
        const user = socket.data.user as AuthUser | undefined;
        if (!user) continue;
        if (user.role === 'admin') {
          socket.emit('regions:updated', payload);
          continue;
        }
        const allowed = new Set(user.assignedRegions.map((r) => r.trim().toLowerCase()));
        socket.emit('regions:updated', {
          regions: payload.regions.filter((r) => allowed.has(r.name.trim().toLowerCase())),
        });
      }
    },
    refreshAccess: (userIds) => {
      for (const socket of io.sockets.sockets.values()) {
        const current = socket.data.user as AuthUser | undefined;
        if (!current) continue;
        if (userIds && !userIds.includes(current.id)) continue;

        const row = db.select().from(users).where(eq(users.id, current.id)).limit(1).all()[0];
        if (!row || row.isActive !== 1) {
          socket.disconnect(true);
          continue;
        }

        const next = buildAuthUser(db, row);
        socket.data.user = next;
        applyRooms(socket, next);
        socket.emit('access:changed');
      }
    },
  };

  return { io, emitters };
}
