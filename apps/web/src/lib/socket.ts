import { io, type Socket } from 'socket.io-client';
import type {
  AttendanceUpdatedEvent,
  EmployeeCreatedEvent,
  EmployeeDeletedEvent,
  EmployeeRemovedEvent,
  RegionsUpdatedEvent,
  RosterReloadedEvent,
} from '@markme/shared';
import { API_URL } from '@/lib/api';

export type SocketConnectionStatus = 'live' | 'reconnecting' | 'offline';

export interface ServerToClientEvents {
  'attendance:updated': (payload: AttendanceUpdatedEvent) => void;
  'employee:created': (payload: EmployeeCreatedEvent) => void;
  'employee:deleted': (payload: EmployeeDeletedEvent) => void;
  /** Row still exists but is no longer part of this user's roster (e.g. region-change check-in reset). */
  'employee:removed': (payload: EmployeeRemovedEvent) => void;
  'roster:reloaded': (payload: RosterReloadedEvent) => void;
  'regions:updated': (payload: RegionsUpdatedEvent) => void;
  /** The admin changed this user's region assignments. */
  'access:changed': () => void;
}

// Room membership is decided by the server from the user's assigned regions; clients send nothing.
export type ClientToServerEvents = Record<string, never>;

export type MarkMeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * `getToken` is evaluated on every (re)connection attempt, so a rotated access token is picked up
 * without tearing the socket down.
 */
export function createMarkMeSocket(getToken: () => string | null): MarkMeSocket {
  return io(API_URL, {
    auth: (cb) => cb({ token: getToken() ?? '' }),
    forceNew: true,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000,
  });
}
