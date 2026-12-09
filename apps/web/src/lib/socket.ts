import { io, type Socket } from 'socket.io-client';
import type {
  AttendanceUpdatedEvent,
  EmployeeCreatedEvent,
  EmployeeDeletedEvent,
  RegionsUpdatedEvent,
  RosterReloadedEvent,
} from '@markme/shared';
import { API_URL } from '@/lib/api';

export type SocketConnectionStatus = 'live' | 'reconnecting' | 'offline';

export interface ServerToClientEvents {
  'attendance:updated': (payload: AttendanceUpdatedEvent) => void;
  'employee:created': (payload: EmployeeCreatedEvent) => void;
  'employee:deleted': (payload: EmployeeDeletedEvent) => void;
  'roster:reloaded': (payload: RosterReloadedEvent) => void;
  'regions:updated': (payload: RegionsUpdatedEvent) => void;
}

export interface ClientToServerEvents {
  'subscribe:all': () => void;
  'subscribe:region': (cluster: string) => void;
}

export type MarkMeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export function createMarkMeSocket(token: string): MarkMeSocket {
  return io(API_URL, {
    auth: { token },
    forceNew: true,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000,
  });
}
