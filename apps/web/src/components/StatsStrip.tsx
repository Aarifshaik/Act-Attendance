import { Users, UserCheck, AlertTriangle, ClipboardList } from 'lucide-react';
import type { DetailedAttendanceStats } from '@markme/shared';
import { AnimatedNumber, BouncyCard } from '@/lib/motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

interface StatsStripProps {
  stats: DetailedAttendanceStats;
  scopeLabel?: string;
}

export function StatsStrip({ stats, scopeLabel }: StatsStripProps) {
  const eligibleTotal =
    stats.eligibleBreakdown.employee +
    stats.eligibleBreakdown.spouse +
    stats.eligibleBreakdown.kids +
    stats.eligibleBreakdown.others;

  const ineligibleTotal =
    stats.ineligibleBreakdown.employee +
    stats.ineligibleBreakdown.spouse +
    stats.ineligibleBreakdown.kids +
    stats.ineligibleBreakdown.others;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <BouncyCard delay={0}>
          <Card className="h-full justify-between">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Expected Headcount
              </CardTitle>
              <div className="size-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                <Users className="size-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold tracking-tight">
                <AnimatedNumber value={stats.totalExpectedCount} />
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Across <span className="tabular-nums font-medium">{stats.totalEmployees}</span>{' '}
                employees{scopeLabel ? ` (${scopeLabel})` : ''}
              </p>
            </CardContent>
          </Card>
        </BouncyCard>

        <BouncyCard delay={0.04}>
          <Card className="h-full justify-between border-status-success/30">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Present Headcount
              </CardTitle>
              <div className="size-8 rounded-lg bg-status-success-subtle text-status-success-foreground flex items-center justify-center">
                <UserCheck className="size-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold tracking-tight text-status-success-foreground">
                <AnimatedNumber value={stats.totalPresentHeadCount} />
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                <span className="tabular-nums font-medium">{stats.markedEmployees}</span> marked ·{' '}
                <span className="tabular-nums font-medium">{stats.pendingEmployees}</span> pending
              </p>
            </CardContent>
          </Card>
        </BouncyCard>

        <BouncyCard delay={0.08}>
          <Card className="h-full justify-between border-status-warning/35">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Ineligible Present
              </CardTitle>
              <div className="size-8 rounded-lg bg-status-warning-subtle text-status-warning-foreground flex items-center justify-center">
                <AlertTriangle className="size-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold tracking-tight text-status-warning-foreground">
                <AnimatedNumber value={stats.totalIneligibleHeadCount} />
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Extra family, guests & ineligible walk-ins
              </p>
            </CardContent>
          </Card>
        </BouncyCard>
      </div>

      <BouncyCard delay={0.1} className="lg:col-span-6">
        <Card className="h-full py-4 gap-3">
          <CardHeader className="flex flex-row items-center justify-between px-5 pb-0">
            <div className="flex items-center gap-2">
              <ClipboardList className="size-4 text-primary" />
              <CardTitle className="text-sm font-semibold">Headcount Breakdown</CardTitle>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="success">Eligible: {eligibleTotal}</Badge>
              <Badge variant="warning">Not Eligible: {ineligibleTotal}</Badge>
            </div>
          </CardHeader>
          <CardContent className="px-5">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-8 px-2">Category</TableHead>
                  <TableHead className="h-8 px-2 text-right">Employee</TableHead>
                  <TableHead className="h-8 px-2 text-right">Spouse</TableHead>
                  <TableHead className="h-8 px-2 text-right">Kids</TableHead>
                  <TableHead className="h-8 px-2 text-right">Others</TableHead>
                  <TableHead className="h-8 px-2 text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow className="hover:bg-transparent">
                  <TableCell className="py-2 px-2 font-medium text-status-success-foreground">
                    Eligible
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.eligibleBreakdown.employee}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.eligibleBreakdown.spouse}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.eligibleBreakdown.kids}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.eligibleBreakdown.others}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right font-semibold tabular-nums">
                    {eligibleTotal}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-transparent">
                  <TableCell className="py-2 px-2 font-medium text-status-warning-foreground">
                    Not Eligible
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.ineligibleBreakdown.employee}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.ineligibleBreakdown.spouse}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.ineligibleBreakdown.kids}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right tabular-nums">
                    {stats.ineligibleBreakdown.others}
                  </TableCell>
                  <TableCell className="py-2 px-2 text-right font-semibold tabular-nums">
                    {ineligibleTotal}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </BouncyCard>
    </div>
  );
}
