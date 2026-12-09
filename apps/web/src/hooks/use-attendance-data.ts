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

export interface UseAttendanceDataOptions {
  /**
   * When null/undefined, loads and subscribes to all regions.
   * When set to a region name, scopes initial load, sync, and socket subscription to that region.
   */
  scopeCluster?: string | null;
}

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

export function useAttendanceData(
  options: UseAttendanceDataOptions = {}
): UseAttendanceDataResult {
  const { scopeCluster = null } = options;
  const { accessToken } = useAuth();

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
  const scopeClusterRef = React.useRef<string | null>(scopeCluster);
  const socketRef = React.useRef<MarkMeSocket | null>(null);
  const hasConnectedOnceRef = React.useRef<boolean>(false);
  const flashTimersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  React.useEffect(() => {
    lastSyncedAtRef.current = lastSyncedAt;
  }, [lastSyncedAt]);

  React.useEffect(() => {
    scopeClusterRef.current = scopeCluster;
  }, [scopeCluster]);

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
    const activeScope = scopeClusterRef.current;
    setError(null);
    setIsSyncing(true);
    try {
      const res = await employeesApi.list(activeScope);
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

  const syncNow = React.useCallback(async () => {
    const activeScope = scopeClusterRef.current;
    setIsSyncing(true);
    try {
      const res = await syncApi.sync(lastSyncedAtRef.current, activeScope);
      if (res.fullReloadRequired) {
        const full = await employeesApi.list(activeScope);
        setEmployees(full.employees);
        setRegions(full.regions);
        setLastSyncedAt(full.syncedAt);
        lastSyncedAtRef.current = full.syncedAt;
      } else {
        if (res.employees.length > 0) {
          setEmployees((prev) => mergeEmployees(prev, res.employees));
          for (const emp of res.employees) {
            markRecentlyUpdated(emp.empId);
          }
        }
        if (res.regions.length > 0) {
          setRegions(res.regions);
        }
        setLastSyncedAt(res.syncedAt);
        lastSyncedAtRef.current = res.syncedAt;
      }
      setError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      setError(msg);
      toast.error('Sync failed', { description: msg });
    } finally {
      setIsSyncing(false);
    }
  }, [markRecentlyUpdated]);

  const upsertEmployeeLocally = React.useCallback(
    (employee: EmployeeWithAttendance, highlight = true) => {
      const activeScope = scopeClusterRef.current;
      if (
        activeScope &&
        employee.cluster.trim().toLowerCase() !== activeScope.trim().toLowerCase()
      ) {
        return;
      }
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

  // Load whenever scopeCluster changes
  React.useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    employeesApi
      .list(scopeCluster)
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
  }, [scopeCluster]);

  // Socket.IO connection lifecycle (only depends on accessToken + stable callbacks)
  React.useEffect(() => {
    if (!accessToken) {
      setSocketStatus('offline');
      return;
    }

    hasConnectedOnceRef.current = false;
    const socket = createMarkMeSocket(accessToken);
    socketRef.current = socket;

    const emitSubscription = () => {
      const cluster = scopeClusterRef.current;
      if (cluster) {
        socket.emit('subscribe:region', cluster);
      } else {
        socket.emit('subscribe:all');
      }
    };

    let refreshingSocketAuth = false;

    const handleConnect = () => {
      setSocketStatus('live');
      emitSubscription();

      if (hasConnectedOnceRef.current) {
        void syncNow();
      } else {
        hasConnectedOnceRef.current = true;
      }
    };

    const handleDisconnect = () => {
      setSocketStatus('reconnecting');
    };

    const handleReconnectAttempt = () => {
      setSocketStatus('reconnecting');
      socket.auth = { token: getAccessToken() || accessToken };
    };

    const handleReconnectFailed = () => {
      setSocketStatus('offline');
    };

    const handleConnectError = (err: Error) => {
      setSocketStatus((prev) => (prev === 'offline' ? 'offline' : 'reconnecting'));
      if (err.message.toLowerCase().includes('unauthorized') && !refreshingSocketAuth) {
        refreshingSocketAuth = true;
        void refreshAccessToken().then((session) => {
          refreshingSocketAuth = false;
          if (session?.accessToken) {
            socket.auth = { token: session.accessToken };
          }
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

    return () => {
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.io.off('reconnect_failed', handleReconnectFailed);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [accessToken, reloadAll, removeEmployeeLocally, syncNow, upsertEmployeeLocally]);

  // Switch room subscription dynamically when scopeCluster toggles while socket is connected
  React.useEffect(() => {
    const socket = socketRef.current;
    if (socket && socket.connected) {
      if (scopeCluster) {
        socket.emit('subscribe:region', scopeCluster);
      } else {
        socket.emit('subscribe:all');
      }
    }
  }, [scopeCluster]);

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
