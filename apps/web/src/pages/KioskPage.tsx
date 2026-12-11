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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type StatusFilter = 'all' | 'pending' | 'present';

export function KioskPage() {
  const { user } = useAuth();
  const assignedRegions = React.useMemo(
    () => user?.assignedRegions ?? [],
    [user?.assignedRegions]
  );

  const [regionFilter, setRegionFilter] = React.useState<string>('ALL');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');

  const [selectedEmployee, setSelectedEmployee] = React.useState<EmployeeWithAttendance | null>(
    null
  );
  const [pendingCheckInRegion, setPendingCheckInRegion] = React.useState<string | null>(null);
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
    removeEmployeeLocally,
  } = useAttendanceData();

  const availableRegions = React.useMemo(() => {
    if (user?.role === 'admin') {
      return regions.map((r) => r.name);
    }
    return assignedRegions.length > 0 ? assignedRegions : regions.map((r) => r.name);
  }, [user?.role, assignedRegions, regions]);

  // Reset the view filter if the user's region assignments change and exclude the current filter.
  React.useEffect(() => {
    if (
      regionFilter !== 'ALL' &&
      !availableRegions.some((r) => r.toLowerCase() === regionFilter.toLowerCase())
    ) {
      setRegionFilter('ALL');
    }
  }, [availableRegions, regionFilter]);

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

  const regionScopedEmployees = React.useMemo(() => {
    if (regionFilter === 'ALL') return employees;
    const target = regionFilter.trim().toLowerCase();
    return employees.filter(
      (emp) =>
        emp.cluster.trim().toLowerCase() === target ||
        emp.attendanceRecord?.checkedInRegion?.trim().toLowerCase() === target
    );
  }, [employees, regionFilter]);

  const stats = React.useMemo(
    () => calculateDetailedStats(regionScopedEmployees),
    [regionScopedEmployees]
  );

  const filteredEmployees = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return regionScopedEmployees.filter((emp) => {
      const marked = hasAnyAttendance(emp.attendanceRecord);
      if (statusFilter === 'pending' && marked) return false;
      if (statusFilter === 'present' && !marked) return false;

      if (!q) return true;
      return (
        emp.empId.toLowerCase().includes(q) ||
        emp.name.toLowerCase().includes(q) ||
        emp.cluster.toLowerCase().includes(q) ||
        (emp.attendanceRecord?.checkedInRegion?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [regionScopedEmployees, searchQuery, statusFilter]);

  const handleSelectRow = React.useCallback(
    (emp: EmployeeWithAttendance) => {
      setPendingCheckInRegion(null);
      handleRowClick(emp);
    },
    [handleRowClick]
  );

  const handleWalkInCreated = (newEmployee: EmployeeWithAttendance) => {
    setPendingCheckInRegion(null);
    upsertEmployeeLocally(newEmployee, true);
    openAttendanceFor(newEmployee);
  };

  const handleWalkInUseExisting = (
    existingEmployee: EmployeeWithAttendance,
    checkedInRegion?: string | null
  ) => {
    setPendingCheckInRegion(checkedInRegion ?? null);
    if (!checkedInRegion) {
      upsertEmployeeLocally(existingEmployee, false);
    }
    handleRowClick(existingEmployee);
  };

  const scopeLabel =
    regionFilter !== 'ALL'
      ? regionFilter
      : availableRegions.length === 1
        ? availableRegions[0]
        : availableRegions.length > 1
          ? availableRegions.join(', ')
          : 'All Regions';

  const hasAnyRegionChange = employees.some((e) => Boolean(e.attendanceRecord?.regionChange));
  const showRegionColumn = availableRegions.length > 1 || hasAnyRegionChange;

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
                  All ({regionScopedEmployees.length})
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
            {/* {availableRegions.length > 1 ? (
              <Select value={regionFilter} onValueChange={setRegionFilter}>
                <SelectTrigger className="w-48" aria-label="Filter by assigned region">
                  <MapPin className="size-3.5 text-muted-foreground mr-1 shrink-0" />
                  <SelectValue placeholder="All Assigned Regions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="ALL">
                      {user?.role === 'admin' ? 'All Regions' : 'All Assigned Regions'}
                    </SelectItem>
                    {availableRegions.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : availableRegions.length === 1 ? (
              <Badge variant="outline" className="gap-1.5 px-3 py-1.5 text-xs font-medium">
                <MapPin className="size-3.5 text-muted-foreground" />
                {availableRegions[0]}
              </Badge>
            ) : null} */}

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
          onSelectEmployee={handleSelectRow}
          isLoading={isLoading}
          showRegionColumn={showRegionColumn}
        />
      </motion.div>

      <AttendanceWarningDialogs {...warningDialogProps} />

      <AttendanceModal
        employee={selectedEmployee}
        open={isAttendanceOpen}
        onOpenChange={(nextOpen) => {
          setIsAttendanceOpen(nextOpen);
          if (!nextOpen) {
            setSelectedEmployee(null);
            setPendingCheckInRegion(null);
          }
        }}
        checkedInRegion={pendingCheckInRegion}
        onSaved={(updated) => upsertEmployeeLocally(updated, true)}
        onDeleted={(empId) => removeEmployeeLocally(empId)}
      />

      <WalkInModal
        open={isWalkInOpen}
        onOpenChange={setIsWalkInOpen}
        regions={regions}
        employees={employees}
        defaultCluster={
          regionFilter !== 'ALL' ? regionFilter : (availableRegions[0] ?? null)
        }
        onCreated={handleWalkInCreated}
        onUseExisting={handleWalkInUseExisting}
      />
    </AppShell>
  );
}
