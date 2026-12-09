import * as React from 'react';
import { MapPin, RefreshCw, Search, UserPlus, X } from 'lucide-react';
import {
  calculateClusterStats,
  calculateDetailedStats,
  hasAnyAttendance,
  type EmployeeWithAttendance,
  type RegionRecord,
} from '@markme/shared';
import { AnimatedNumber, BouncyCard } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { EmployeeTable } from '@/components/EmployeeTable';
import { StatsStrip } from '@/components/StatsStrip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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

interface OverviewTabProps {
  employees: EmployeeWithAttendance[];
  regions: RegionRecord[];
  isLoading: boolean;
  isSyncing: boolean;
  recentlyUpdatedIds: Set<string>;
  onSyncNow: () => void;
  onSelectEmployee: (employee: EmployeeWithAttendance) => void;
  onOpenWalkIn: () => void;
}

export function OverviewTab({
  employees,
  regions,
  isLoading,
  isSyncing,
  recentlyUpdatedIds,
  onSyncNow,
  onSelectEmployee,
  onOpenWalkIn,
}: OverviewTabProps) {
  const [regionFilter, setRegionFilter] = React.useState<string>('ALL');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = React.useState('');

  const overallStats = React.useMemo(() => calculateDetailedStats(employees), [employees]);

  const clusterStats = React.useMemo(
    () =>
      calculateClusterStats(
        employees,
        regions.map((r) => r.name)
      ),
    [employees, regions]
  );

  const filteredEmployees = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      if (regionFilter !== 'ALL' && emp.cluster !== regionFilter) return false;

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
  }, [employees, regionFilter, statusFilter, searchQuery]);

  const handleToggleRegionCard = (clusterName: string) => {
    setRegionFilter((prev) => (prev === clusterName ? 'ALL' : clusterName));
  };

  return (
    <div className="flex flex-col gap-6">
      <StatsStrip stats={overallStats} />

      {/* Region Breakdown Cards */}
      {clusterStats.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MapPin className="size-4 text-primary" />
              <h3 className="text-sm font-semibold">Regions Overview</h3>
              <span className="text-xs text-muted-foreground">
                (Click a region card to filter table)
              </span>
            </div>
            {regionFilter !== 'ALL' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRegionFilter('ALL')}
              >
                <X data-icon="inline-start" />
                Clear Region Filter ({regionFilter})
              </Button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {clusterStats.map((cluster, idx) => {
              const isSelected = regionFilter === cluster.cluster;
              const pct =
                cluster.totalEmployees > 0
                  ? Math.round((cluster.markedEmployees / cluster.totalEmployees) * 100)
                  : 0;

              return (
                <BouncyCard
                  key={cluster.cluster}
                  interactive
                  delay={idx * 0.04}
                  onClick={() => handleToggleRegionCard(cluster.cluster)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleToggleRegionCard(cluster.cluster);
                    }
                  }}
                >
                  <Card
                    className={cn(
                      'py-4 gap-3 transition-colors',
                      isSelected
                        ? 'border-primary ring-2 ring-primary/20 bg-accent/30'
                        : 'hover:border-primary/40'
                    )}
                  >
                    <CardHeader className="px-4 pb-0 flex flex-row items-center justify-between gap-2">
                      <CardTitle className="text-sm font-semibold truncate">
                        {cluster.cluster}
                      </CardTitle>
                      <Badge variant={isSelected ? 'default' : 'secondary'} className="tabular-nums">
                        {pct}%
                      </Badge>
                    </CardHeader>
                    <CardContent className="px-4 flex flex-col gap-2.5">
                      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="flex flex-col">
                          <span className="text-muted-foreground">Marked</span>
                          <span className="font-semibold tabular-nums">
                            <AnimatedNumber value={cluster.markedEmployees} /> /{' '}
                            {cluster.totalEmployees}
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-muted-foreground">Present</span>
                          <span className="font-semibold text-status-success-foreground tabular-nums">
                            <AnimatedNumber value={cluster.presentHeadCount} />
                          </span>
                        </div>
                        <div className="flex flex-col">
                          <span className="text-muted-foreground">Expected</span>
                          <span className="font-semibold tabular-nums">
                            <AnimatedNumber value={cluster.totalExpectedCount} />
                          </span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </BouncyCard>
              );
            })}
          </div>
        </div>
      )}

      {/* Search & Filter Action Bar */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap flex-1 min-w-[280px]">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="size-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              aria-label="Search roster"
              placeholder="Search Emp ID, name, or region..."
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

          <Select value={regionFilter} onValueChange={setRegionFilter}>
            <SelectTrigger className="w-44" aria-label="Filter by region">
              <SelectValue placeholder="All Regions" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">All Regions</SelectItem>
                {clusterStats.map((c) => (
                  <SelectItem key={c.cluster} value={c.cluster}>
                    {c.cluster}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Tabs
            value={statusFilter}
            onValueChange={(val) => setStatusFilter(val as StatusFilter)}
          >
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="pending">Pending</TabsTrigger>
              <TabsTrigger value="present">Present</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="flex items-center gap-2.5">
          <Button type="button" variant="outline" onClick={onSyncNow} disabled={isSyncing}>
            <RefreshCw
              data-icon="inline-start"
              className={isSyncing ? 'animate-spin' : undefined}
            />
            Sync Now
          </Button>
          <Button type="button" onClick={onOpenWalkIn}>
            <UserPlus data-icon="inline-start" />
            Add Walk-In
          </Button>
        </div>
      </div>

      <EmployeeTable
        employees={filteredEmployees}
        recentlyUpdatedIds={recentlyUpdatedIds}
        onSelectEmployee={onSelectEmployee}
        isLoading={isLoading}
        showRegionColumn
      />
    </div>
  );
}
