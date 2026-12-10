import * as React from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  MapPin,
  RefreshCw,
  Search,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  calculateDetailedStats,
  countPresentMembers,
  hasAnyAttendance,
  isEmployeeEligible,
  type EmployeeWithAttendance,
} from '@markme/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useAttendanceData } from '@/hooks/use-attendance-data';
import { pageTransitionProps } from '@/lib/motion';
import { AppShell } from '@/components/AppShell';
import { AttendanceModal } from '@/components/AttendanceModal';
import { EmployeeTable } from '@/components/EmployeeTable';
import { StatsStrip } from '@/components/StatsStrip';
import { WalkInModal } from '@/components/WalkInModal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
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

  const [eligibilityWarnEmp, setEligibilityWarnEmp] =
    React.useState<EmployeeWithAttendance | null>(null);
  const [alreadyMarkedWarnEmp, setAlreadyMarkedWarnEmp] =
    React.useState<EmployeeWithAttendance | null>(null);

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
      if (isAttendanceOpen || isWalkInOpen || eligibilityWarnEmp || alreadyMarkedWarnEmp) {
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
  }, [isAttendanceOpen, isWalkInOpen, eligibilityWarnEmp, alreadyMarkedWarnEmp, searchQuery]);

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

  const openAttendanceFor = (emp: EmployeeWithAttendance) => {
    setSelectedEmployee(emp);
    setIsAttendanceOpen(true);
  };

  const handleRowClick = (emp: EmployeeWithAttendance) => {
    const marked = hasAnyAttendance(emp.attendanceRecord);
    const eligible = isEmployeeEligible(emp);

    if (marked) {
      setAlreadyMarkedWarnEmp(emp);
      return;
    }

    if (!eligible) {
      setEligibilityWarnEmp(emp);
      return;
    }

    openAttendanceFor(emp);
  };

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

      {/* Eligibility Warning AlertDialog (Destructive Theming) */}
      <AlertDialog
        open={Boolean(eligibilityWarnEmp)}
        onOpenChange={(open) => {
          if (!open) setEligibilityWarnEmp(null);
        }}
      >
        <AlertDialogContent className="border-destructive/40">
          {eligibilityWarnEmp && (
            <>
              <AlertDialogHeader>
                <div className="flex items-center gap-2.5">
                  <div className="size-9 rounded-lg bg-destructive/15 text-destructive border border-destructive/30 flex items-center justify-center shrink-0">
                    <AlertTriangle className="size-5" aria-hidden="true" />
                  </div>
                  <AlertDialogTitle className="text-destructive">
                    Employee Not Eligible
                  </AlertDialogTitle>
                </div>
                <AlertDialogDescription>
                  <span className="font-semibold text-foreground">{eligibilityWarnEmp.name}</span>{' '}
                  (#{eligibilityWarnEmp.empId}) is listed as{' '}
                  <span className="font-semibold text-destructive">Not Eligible</span>. Attendance
                  marked here will be recorded under ineligible headcount (Lunch Tokens only).
                  Continue to check-in?
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setEligibilityWarnEmp(null)}>
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => {
                    const target = eligibilityWarnEmp;
                    setEligibilityWarnEmp(null);
                    openAttendanceFor(target);
                  }}
                >
                  Continue Check-In
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      {/* Already Marked Warning AlertDialog (Destructive Theming) */}
      <AlertDialog
        open={Boolean(alreadyMarkedWarnEmp)}
        onOpenChange={(open) => {
          if (!open) setAlreadyMarkedWarnEmp(null);
        }}
      >
        <AlertDialogContent className="border-destructive/40">
          {alreadyMarkedWarnEmp && (
            <>
              <AlertDialogHeader>
                <div className="flex items-center gap-2.5">
                  <div className="size-9 rounded-lg bg-destructive/15 text-destructive border border-destructive/30 flex items-center justify-center shrink-0">
                    <UserCheck className="size-5" aria-hidden="true" />
                  </div>
                  <AlertDialogTitle className="text-destructive">
                    Already Marked Present
                  </AlertDialogTitle>
                </div>
                <AlertDialogDescription className="flex flex-col gap-2">
                  <span>
                    <span className="font-semibold text-foreground">
                      {alreadyMarkedWarnEmp.name}
                    </span>{' '}
                    (#{alreadyMarkedWarnEmp.empId}) was already checked in by{' '}
                    <span className="font-semibold text-foreground">
                      {alreadyMarkedWarnEmp.attendanceRecord?.markedByName}
                    </span>{' '}
                    with{' '}
                    <span className="font-semibold text-foreground">
                      {countPresentMembers(alreadyMarkedWarnEmp.attendanceRecord)}
                    </span>{' '}
                    attendee(s).
                  </span>
                  {!isEmployeeEligible(alreadyMarkedWarnEmp) && (
                    <Badge variant="destructive" className="w-fit">
                      Note: Employee eligibility is Not Eligible
                    </Badge>
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setAlreadyMarkedWarnEmp(null)}>
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => {
                    const target = alreadyMarkedWarnEmp;
                    setAlreadyMarkedWarnEmp(null);
                    openAttendanceFor(target);
                  }}
                >
                  Edit Attendance
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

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
