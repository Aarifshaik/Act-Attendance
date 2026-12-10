import * as React from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  MapPin,
  RefreshCw,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import {
  calculateDetailedStats,
  hasAnyAttendance,
  type EmployeeWithAttendance,
} from '@markme/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useAttendanceData } from '@/hooks/use-attendance-data';
import { pageTransitionProps } from '@/lib/motion';
import { AppShell } from '@/components/AppShell';
import { AttendanceModal } from '@/components/AttendanceModal';
import {
  AttendanceWarningDialogs,
  useAttendanceSelection,
} from '@/components/AttendanceWarningDialogs';
import { EmployeeTable } from '@/components/EmployeeTable';
import { StatsStrip } from '@/components/StatsStrip';
import { WalkInModal } from '@/components/WalkInModal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type StatusFilter = 'all' | 'pending' | 'present';

export function KioskPage() {
  const { user } = useAuth();
  const assignedCluster = user?.assignedCluster ?? null;

  const [showAllRegions, setShowAllRegions] = React.useState<boolean>(() => !assignedCluster);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');

  const [selectedEmployee, setSelectedEmployee] = React.useState<EmployeeWithAttendance | null>(
    null
  );
  const [isAttendanceOpen, setIsAttendanceOpen] = React.useState(false);
  const [isWalkInOpen, setIsWalkInOpen] = React.useState(false);

  const openAttendanceFor = React.useCallback((emp: EmployeeWithAttendance) => {
    setSelectedEmployee(emp);
    setIsAttendanceOpen(true);
  }, []);

  const {
    handleSelectEmployee: handleRowClick,
    hasOpenWarning,
    warningDialogProps,
  } = useAttendanceSelection(openAttendanceFor);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);

  const activeScopeCluster = showAllRegions ? null : assignedCluster;

  const {
    employees,
    regions,
    isLoading,
    isSyncing,
    error,
    socketStatus,
    recentlyUpdatedIds,
    syncNow,
    upsertEmployeeLocally,
  } = useAttendanceData({ scopeCluster: activeScopeCluster });

  // Keyboard shortcuts: "/" focuses search, "Esc" clears search when focused or not in modal
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isAttendanceOpen || isWalkInOpen || hasOpenWarning) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (e.key === '/' && !isTyping) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'Escape' && searchQuery) {
        setSearchQuery('');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAttendanceOpen, isWalkInOpen, hasOpenWarning, searchQuery]);

  const stats = React.useMemo(() => calculateDetailedStats(employees), [employees]);

  const filteredEmployees = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      const marked = hasAnyAttendance(emp.attendanceRecord);
      if (statusFilter === 'pending' && marked) return false;
      if (statusFilter === 'present' && !marked) return false;

      if (!q) return true;
      return (
        emp.empId.toLowerCase().includes(q) ||
        emp.name.toLowerCase().includes(q) ||
        emp.cluster.toLowerCase().includes(q)
      );
    });
  }, [employees, searchQuery, statusFilter]);

  const handleWalkInCreated = (newEmployee: EmployeeWithAttendance) => {
    upsertEmployeeLocally(newEmployee, true);
    openAttendanceFor(newEmployee);
  };

  const handleWalkInUseExisting = (existingEmployee: EmployeeWithAttendance) => {
    upsertEmployeeLocally(existingEmployee, false);
    handleRowClick(existingEmployee);
  };

  const scopeLabel = activeScopeCluster ? activeScopeCluster : 'All Regions';

  return (
    <AppShell socketStatus={socketStatus}>
      <motion.div {...pageTransitionProps} className="flex flex-col gap-5">
        {error && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <StatsStrip stats={stats} scopeLabel={scopeLabel} />

        {/* Action Bar */}
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="size-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                ref={searchInputRef}
                aria-label="Search employees"
                placeholder="Search by Emp ID, name, or region... (Press /)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 pr-8"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            <Tabs
              value={statusFilter}
              onValueChange={(val) => setStatusFilter(val as StatusFilter)}
            >
              <TabsList>
                <TabsTrigger value="all">
                  All ({employees.length})
                </TabsTrigger>
                <TabsTrigger value="pending">
                  Pending ({stats.pendingEmployees})
                </TabsTrigger>
                <TabsTrigger value="present">
                  Present ({stats.markedEmployees})
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5">
              <MapPin className="size-3.5 text-muted-foreground" />
              <Label htmlFor="all-regions-switch" className="text-xs font-medium cursor-pointer">
                All Regions
              </Label>
              <Switch
                id="all-regions-switch"
                aria-label="All Regions"
                checked={showAllRegions}
                disabled={!assignedCluster}
                onCheckedChange={setShowAllRegions}
              />
              {!showAllRegions && assignedCluster && (
                <Badge variant="outline" className="text-[11px] px-2 py-0">
                  {assignedCluster}
                </Badge>
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => void syncNow()}
              disabled={isSyncing}
            >
              <RefreshCw
                data-icon="inline-start"
                className={isSyncing ? 'animate-spin' : undefined}
              />
              Sync Now
            </Button>

            <Button type="button" onClick={() => setIsWalkInOpen(true)}>
              <UserPlus data-icon="inline-start" />
              Add Walk-In
            </Button>
          </div>
        </div>

        <EmployeeTable
          employees={filteredEmployees}
          recentlyUpdatedIds={recentlyUpdatedIds}
          onSelectEmployee={handleRowClick}
          isLoading={isLoading}
          showRegionColumn={showAllRegions}
        />
      </motion.div>

      <AttendanceWarningDialogs {...warningDialogProps} />

      <AttendanceModal
        employee={selectedEmployee}
        open={isAttendanceOpen}
        onOpenChange={(nextOpen) => {
          setIsAttendanceOpen(nextOpen);
          if (!nextOpen) setSelectedEmployee(null);
        }}
        onSaved={(updated) => upsertEmployeeLocally(updated, true)}
      />

      <WalkInModal
        open={isWalkInOpen}
        onOpenChange={setIsWalkInOpen}
        regions={regions}
        employees={employees}
        defaultCluster={activeScopeCluster ?? assignedCluster}
        onCreated={handleWalkInCreated}
        onUseExisting={handleWalkInUseExisting}
      />
    </AppShell>
  );
}
