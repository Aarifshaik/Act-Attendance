import * as React from 'react';
import { motion } from 'motion/react';
import { ArrowDown, ArrowUp, ArrowUpDown, Clock, SearchX, Sparkles, UserCheck } from 'lucide-react';
import {
  countPresentMembers,
  hasAnyAttendance,
  isEmployeeEligible,
  type EmployeeWithAttendance,
} from '@markme/shared';
import { SPRING_BOUNCY } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export type SortKey =
  | 'empId'
  | 'name'
  | 'cluster'
  | 'eligibility'
  | 'expectedCount'
  | 'presentCount'
  | 'status';

export type SortDirection = 'asc' | 'desc';

interface EmployeeTableProps {
  employees: EmployeeWithAttendance[];
  recentlyUpdatedIds: Set<string>;
  onSelectEmployee: (employee: EmployeeWithAttendance) => void;
  isLoading?: boolean;
  showRegionColumn?: boolean;
  emptyMessage?: string;
}

export function EmployeeTable({
  employees,
  recentlyUpdatedIds,
  onSelectEmployee,
  isLoading = false,
  showRegionColumn = true,
  emptyMessage = 'No employees match the current filters.',
}: EmployeeTableProps) {
  const [sortKey, setSortKey] = React.useState<SortKey>('name');
  const [sortDir, setSortDir] = React.useState<SortDirection>('asc');

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const sortedEmployees = React.useMemo(() => {
    const copy = [...employees];
    copy.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'empId':
          cmp = a.empId.localeCompare(b.empId, undefined, { numeric: true });
          break;
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'cluster':
          cmp = a.cluster.localeCompare(b.cluster);
          break;
        case 'eligibility':
          cmp = Number(isEmployeeEligible(b)) - Number(isEmployeeEligible(a));
          break;
        case 'expectedCount':
          cmp = a.expectedCount - b.expectedCount;
          break;
        case 'presentCount':
          cmp = countPresentMembers(a.attendanceRecord) - countPresentMembers(b.attendanceRecord);
          break;
        case 'status':
          cmp =
            Number(hasAnyAttendance(a.attendanceRecord)) -
            Number(hasAnyAttendance(b.attendanceRecord));
          break;
      }
      if (cmp === 0) {
        cmp = a.name.localeCompare(b.name);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [employees, sortKey, sortDir]);

  const SortIcon = ({ column }: { column: SortKey }) => {
    if (sortKey !== column) {
      return <ArrowUpDown className="size-3.5 opacity-50" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="size-3.5 text-primary" />
    ) : (
      <ArrowDown className="size-3.5 text-primary" />
    );
  };

  const renderSortHeader = (label: string, key: SortKey, alignRight = false) => (
    <button
      type="button"
      onClick={() => handleSort(key)}
      className={cn(
        'inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer outline-none focus-visible:text-primary',
        alignRight && 'ml-auto'
      )}
    >
      <span>{label}</span>
      <SortIcon column={key} />
    </button>
  );

  if (isLoading) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <Skeleton key={idx} className="h-11 w-full rounded-md" />
        ))}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-[120px]">{renderSortHeader('Emp ID', 'empId')}</TableHead>
            <TableHead>{renderSortHeader('Employee Name', 'name')}</TableHead>
            {showRegionColumn && <TableHead>{renderSortHeader('Region', 'cluster')}</TableHead>}
            <TableHead>{renderSortHeader('Eligibility', 'eligibility')}</TableHead>
            <TableHead className="text-right">
              {renderSortHeader('Expected', 'expectedCount', true)}
            </TableHead>
            <TableHead className="text-right">
              {renderSortHeader('Present', 'presentCount', true)}
            </TableHead>
            <TableHead>{renderSortHeader('Status', 'status')}</TableHead>
            <TableHead className="hidden xl:table-cell">Marked By</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedEmployees.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={showRegionColumn ? 8 : 7}
                className="h-32 text-center text-muted-foreground"
              >
                <div className="flex flex-col items-center justify-center gap-1.5">
                  <SearchX className="size-5 opacity-60" aria-hidden="true" />
                  <span className="text-sm font-medium text-foreground">{emptyMessage}</span>
                  <span className="text-xs text-muted-foreground">
                    Try adjusting your search query, region, or status filter.
                  </span>
                </div>
              </TableCell>
            </TableRow>
          ) : (
            sortedEmployees.map((emp) => {
              const marked = hasAnyAttendance(emp.attendanceRecord);
              const presentCount = countPresentMembers(emp.attendanceRecord);
              const eligible = isEmployeeEligible(emp);
              const isFlashing = recentlyUpdatedIds.has(emp.empId);

              return (
                <TableRow
                  key={emp.empId}
                  tabIndex={0}
                  onClick={() => onSelectEmployee(emp)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectEmployee(emp);
                    }
                  }}
                  className={cn(
                    'cursor-pointer transition-colors duration-300 focus-visible:bg-accent/70 focus-visible:outline-none',
                    isFlashing && 'bg-status-success-subtle/70 ring-1 ring-inset ring-status-success/40'
                  )}
                >
                  <TableCell className="font-mono text-xs font-medium text-foreground">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span>{emp.empId}</span>
                      {emp.isWalkIn && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                          Walk-In
                        </Badge>
                      )}
                      {emp.attendanceRecord?.regionChange && (
                        <Badge
                          variant="warning"
                          className="text-[10px] px-1.5 py-0"
                          title={
                            emp.attendanceRecord.checkedInRegion
                              ? `Checked in at ${emp.attendanceRecord.checkedInRegion}`
                              : 'Checked in at another region'
                          }
                        >
                          Region Change
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{emp.name}</span>
                      {isFlashing && (
                        <motion.span
                          initial={{ scale: 0.7, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={SPRING_BOUNCY}
                          className="inline-flex"
                        >
                          <Badge variant="success" className="text-[10px] px-1.5 py-0">
                            <Sparkles className="size-2.5" />
                            Updated
                          </Badge>
                        </motion.span>
                      )}
                    </div>
                  </TableCell>
                  {showRegionColumn && (
                    <TableCell className="text-muted-foreground">
                      <div className="flex flex-col">
                        <span>{emp.cluster}</span>
                        {emp.attendanceRecord?.regionChange &&
                          emp.attendanceRecord.checkedInRegion && (
                            <span className="text-[11px] text-status-warning-foreground">
                              Checked in: {emp.attendanceRecord.checkedInRegion}
                            </span>
                          )}
                      </div>
                    </TableCell>
                  )}
                  <TableCell>
                    <Badge variant={eligible ? 'success' : 'destructive-subtle'}>
                      {emp.eligibility}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums text-muted-foreground">
                    {emp.expectedCount}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums font-semibold">
                    {presentCount}
                  </TableCell>
                  <TableCell>
                    {marked ? (
                      <Badge variant="success">
                        <UserCheck className="size-3" />
                        Present
                      </Badge>
                    ) : (
                      <Badge variant="secondary">
                        <Clock className="size-3" />
                        Pending
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="hidden xl:table-cell text-xs text-muted-foreground">
                    {emp.attendanceRecord ? (
                      <div className="flex flex-col">
                        <span className="text-foreground font-medium truncate max-w-[160px]">
                          {emp.attendanceRecord.markedByName}
                        </span>
                        <span className="text-[11px]">
                          {new Date(emp.attendanceRecord.markedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {emp.attendanceRecord.regionChange &&
                            emp.attendanceRecord.checkedInRegion &&
                            ` • ${emp.attendanceRecord.checkedInRegion}`}
                        </span>
                      </div>
                    ) : (
                      <span>—</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );
}
