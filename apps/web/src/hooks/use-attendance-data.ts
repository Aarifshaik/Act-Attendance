import * as React from 'react';
import { toast } from 'sonner';
import type { EmployeeWithAttendance, RegionRecord } from '@markme/shared';
import { employeesApi, getAccessToken, refreshAccessToken, syncApi } from '@/lib/api';
import {
  createMarkMeSocket,
  type MarkMeSocket,
  type SocketConnectionStatus,
} from '@/lib/socket';
import { useAuth } from '@/contexts/AuthContext';

export interface UseAttendanceDataResult {
  employees: EmployeeWithAttendance[];
  regions: RegionRecord[];
  lastSyncedAt: string | null;
  isLoading: boolean;
  isSyncing: boolean;
  error: string | null;
  socketStatus: SocketConnectionStatus;
  recentlyUpdatedIds: Set<string>;
  reloadAll: () => Promise<void>;
  syncNow: () => Promise<void>;
  upsertEmployeeLocally: (employee: EmployeeWithAttendance, highlight?: boolean) => void;
  removeEmployeeLocally: (empId: string) => void;
}

/** While the socket is not live, fall back to polling the delta endpoint at this interval. */
const OFFLINE_POLL_INTERVAL_MS = 45_000;

function mergeEmployees(
  current: EmployeeWithAttendance[],
  updates: EmployeeWithAttendance[]
): EmployeeWithAttendance[] {
  if (updates.length === 0) return current;
  const map = new Map<string, EmployeeWithAttendance>();
  for (const emp of current) {
    map.set(emp.empId, emp);
  }
  for (const emp of updates) {
    map.set(emp.empId, emp);
  }
  return Array.from(map.values());
}

/**
 * Loads the roster visible to the signed-in user (the server decides which regions that is) and keeps
 * it live over Socket.IO. Admins receive everything; kiosk users only their assigned regions.
 */
export function useAttendanceData(): UseAttendanceDataResult {
  const { accessToken } = useAuth();
  // The socket only needs to be rebuilt on login/logout; rotated tokens are read at connect time.
  const isAuthed = Boolean(accessToken);

  const [employees, setEmployees] = React.useState<EmployeeWithAttendance[]>([]);
  const [regions, setRegions] = React.useState<RegionRecord[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState<boolean>(true);
  const [isSyncing, setIsSyncing] = React.useState<boolean>(false);
  const [error, setError] = React.useState<string | null>(null);
  const [socketStatus, setSocketStatus] = React.useState<SocketConnectionStatus>('offline');
  const [recentlyUpdatedIds, setRecentlyUpdatedIds] = React.useState<Set<string>>(
    () => new Set()
  );

  const lastSyncedAtRef = React.useRef<string | null>(null);
  const socketRef = React.useRef<MarkMeSocket | null>(null);
  const hasConnectedOnceRef = React.useRef<boolean>(false);
  const flashTimersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  React.useEffect(() => {
    lastSyncedAtRef.current = lastSyncedAt;
  }, [lastSyncedAt]);

  const markRecentlyUpdated = React.useCallback((empId: string) => {
    const existingTimer = flashTimersRef.current.get(empId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    setRecentlyUpdatedIds((prev) => {
      const next = new Set(prev);
      next.add(empId);
      return next;
    });

    const timer = setTimeout(() => {
      flashTimersRef.current.delete(empId);
      setRecentlyUpdatedIds((prev) => {
        if (!prev.has(empId)) return prev;
        const next = new Set(prev);
        next.delete(empId);
        return next;
      });
    }, 2000);

    flashTimersRef.current.set(empId, timer);
  }, []);

  React.useEffect(() => {
    const timers = flashTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const reloadAll = React.useCallback(async () => {
    setError(null);
    setIsSyncing(true);
    try {
      const res = await employeesApi.list();
      setEmployees(res.employees);
      setRegions(res.regions);
      setLastSyncedAt(res.syncedAt);
      lastSyncedAtRef.current = res.syncedAt;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load attendance data';
      setError(msg);
      toast.error('Failed to load attendance data', { description: msg });
    } finally {
      setIsLoading(false);
      setIsSyncing(false);
    }
  }, []);

  const runSync = React.useCallback(
    async (silent: boolean) => {
      setIsSyncing(true);
      try {
        const res = await syncApi.sync(lastSyncedAtRef.current);
        if (res.fullReloadRequired) {
          setEmployees(res.employees);
          setRegions(res.regions);
        } else {
          const visibleIds = new Set(res.employeeIds);
          setEmployees((prev) => {
            const merged = mergeEmployees(prev, res.employees);
            // Deltas carry only changed rows, so drop rows that were deleted, moved to another
            // region, or reset out of this user's scope while we were not listening.
            return merged.filter((emp) => visibleIds.has(emp.empId));
          });
          for (const emp of res.employees) {
            markRecentlyUpdated(emp.empId);
          }
          setRegions(res.regions);
        }
        setLastSyncedAt(res.syncedAt);
        lastSyncedAtRef.current = res.syncedAt;
        setError(null);
      } catch (err) {
        if (!silent) {
          const msg = err instanceof Error ? err.message : 'Sync failed';
          setError(msg);
          toast.error('Sync failed', { description: msg });
        }
      } finally {
        setIsSyncing(false);
      }
    },
    [markRecentlyUpdated]
  );

  const syncNow = React.useCallback(() => runSync(false), [runSync]);
  const silentSync = React.useCallback(() => runSync(true), [runSync]);

  const upsertEmployeeLocally = React.useCallback(
    (employee: EmployeeWithAttendance, highlight = true) => {
      setEmployees((prev) => mergeEmployees(prev, [employee]));
      if (highlight) {
        markRecentlyUpdated(employee.empId);
      }
    },
    [markRecentlyUpdated]
  );

  const removeEmployeeLocally = React.useCallback((empId: string) => {
    setEmployees((prev) => prev.filter((emp) => emp.empId !== empId));
  }, []);

  // Initial load
  React.useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    employeesApi
      .list()
      .then((res) => {
        if (cancelled) return;
        setEmployees(res.employees);
        setRegions(res.regions);
        setLastSyncedAt(res.syncedAt);
        lastSyncedAtRef.current = res.syncedAt;
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to load employees';
        setError(msg);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Socket.IO connection lifecycle: one socket per login session.
  React.useEffect(() => {
    if (!isAuthed) {
      setSocketStatus('offline');
      return;
    }

    hasConnectedOnceRef.current = false;
    const socket = createMarkMeSocket(getAccessToken);
    socketRef.current = socket;

    let refreshingSocketAuth = false;

    const handleConnect = () => {
      setSocketStatus('live');

      // Anything that happened while we were disconnected is fetched via the delta endpoint.
      if (hasConnectedOnceRef.current) {
        void silentSync();
      } else {
        hasConnectedOnceRef.current = true;
      }
    };

    const handleDisconnect = (reason: string) => {
      setSocketStatus('reconnecting');
      // "io server disconnect" is not retried automatically by socket.io-client.
      if (reason === 'io server disconnect') {
        void refreshAccessToken().then((session) => {
          if (session?.accessToken) {
            socket.connect();
          } else {
            setSocketStatus('offline');
          }
        });
      }
    };

    const handleReconnectAttempt = () => {
      setSocketStatus('reconnecting');
    };

    const handleReconnectFailed = () => {
      setSocketStatus('offline');
    };

    const handleConnectError = (err: Error) => {
      setSocketStatus((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
      const message = err.message.toLowerCase();
      if (
        (message.includes('unauthorized') || message.includes('token required')) &&
        !refreshingSocketAuth
      ) {
        // The next reconnect attempt reads the refreshed token via the auth callback.
        refreshingSocketAuth = true;
        void refreshAccessToken().finally(() => {
          refreshingSocketAuth = false;
        });
      }
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    socket.io.on('reconnect_failed', handleReconnectFailed);
    socket.on('connect_error', handleConnectError);

    socket.on('attendance:updated', (payload) => {
      upsertEmployeeLocally(payload.employee, true);
    });

    socket.on('employee:created', (payload) => {
      upsertEmployeeLocally(payload.employee, true);
    });

    socket.on('employee:deleted', (payload) => {
      removeEmployeeLocally(payload.empId);
    });

    socket.on('employee:removed', (payload) => {
      removeEmployeeLocally(payload.empId);
    });

    socket.on('roster:reloaded', (payload) => {
      toast.info(
        payload.reason === 'reset'
          ? 'Event data reset by administrator'
          : 'Roster updated by administrator'
      );
      void reloadAll();
    });

    socket.on('regions:updated', (payload) => {
      setRegions(payload.regions);
    });

    socket.on('access:changed', () => {
      // Region assignments changed: refresh the profile (AuthUser) and reload the roster for the new scope.
      void refreshAccessToken();
      void reloadAll();
    });

    return () => {
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.io.off('reconnect_failed', handleReconnectFailed);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [isAuthed, reloadAll, removeEmployeeLocally, silentSync, upsertEmployeeLocally]);

  // Safety nets that do not depend on the socket: catch up when the tab/tablet wakes or the network returns.
  React.useEffect(() => {
    if (!isAuthed) return;

    const onVisible = () => {
      if (document.visibilityState === 'visible') void silentSync();
    };
    const onOnline = () => void silentSync();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [isAuthed, silentSync]);

  // While the socket is not live, poll the delta endpoint so desks keep converging.
  React.useEffect(() => {
    if (!isAuthed || socketStatus === 'live') return;
    const id = setInterval(() => void silentSync(), OFFLINE_POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [isAuthed, socketStatus, silentSync]);

  return {
    employees,
    regions,
    lastSyncedAt,
    isLoading,
    isSyncing,
    error,
    socketStatus,
    recentlyUpdatedIds,
    reloadAll,
    syncNow,
    upsertEmployeeLocally,
    removeEmployeeLocally,
  };
}
