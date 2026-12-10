import * as React from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Loader2,
  MapPin,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  createWalkInSchema,
  hasAnyAttendance,
  isEmployeeEligible,
  type EmployeeWithAttendance,
  type RegionRecord,
} from '@markme/shared';
import { ApiError, employeesApi } from '@/lib/api';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type WalkInFormInput = z.input<typeof createWalkInSchema>;
type WalkInFormOutput = z.output<typeof createWalkInSchema>;

interface WalkInModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  regions: RegionRecord[];
  employees?: EmployeeWithAttendance[];
  defaultCluster?: string | null;
  onCreated: (employee: EmployeeWithAttendance) => void;
  onUseExisting?: (employee: EmployeeWithAttendance) => void;
}

export function WalkInModal({
  open,
  onOpenChange,
  regions,
  employees = [],
  defaultCluster,
  onCreated,
  onUseExisting,
}: WalkInModalProps) {
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [remoteMatch, setRemoteMatch] = React.useState<EmployeeWithAttendance | null>(null);

  const activeRegions = React.useMemo(
    () => regions.filter((r) => r.isActive),
    [regions]
  );

  const resolvedDefaultCluster =
    defaultCluster || activeRegions[0]?.name || regions[0]?.name || '';

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<WalkInFormInput, unknown, WalkInFormOutput>({
    resolver: zodResolver(createWalkInSchema),
    defaultValues: {
      empId: '',
      name: '',
      cluster: resolvedDefaultCluster,
    },
  });

  const watchedEmpId = useWatch({ control, name: 'empId' }) ?? '';
  const trimmedEmpId = watchedEmpId.trim();

  const localMatch = React.useMemo(() => {
    if (!trimmedEmpId) return null;
    const target = trimmedEmpId.toLowerCase();
    return employees.find((emp) => emp.empId.trim().toLowerCase() === target) ?? null;
  }, [employees, trimmedEmpId]);

  const matchedEmployee =
    localMatch ??
    (remoteMatch && remoteMatch.empId.trim().toLowerCase() === trimmedEmpId.toLowerCase()
      ? remoteMatch
      : null);

  React.useEffect(() => {
    if (open) {
      setSubmitError(null);
      setRemoteMatch(null);
      reset({
        empId: '',
        name: '',
        cluster: resolvedDefaultCluster,
      });
    }
  }, [open, resolvedDefaultCluster, reset]);

  React.useEffect(() => {
    if (!open || !trimmedEmpId || localMatch || typeof employeesApi.lookup !== 'function') {
      if (!trimmedEmpId || localMatch) {
        setRemoteMatch(null);
      }
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void employeesApi
        .lookup(trimmedEmpId)
        .then((res) => {
          if (!cancelled) {
            setRemoteMatch(res.employee ?? null);
          }
        })
        .catch(() => {
          // Ignore transient lookup errors; POST /walk-in enforces 409 check on submit
        });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, trimmedEmpId, localMatch]);

  const handleUseExisting = () => {
    if (!matchedEmployee) return;
    onOpenChange(false);
    if (onUseExisting) {
      onUseExisting(matchedEmployee);
    } else {
      onCreated(matchedEmployee);
    }
  };

  const onSubmit = async (values: WalkInFormOutput) => {
    if (matchedEmployee) {
      handleUseExisting();
      return;
    }
    setSubmitError(null);
    try {
      const res = await employeesApi.createWalkIn(values);
      onOpenChange(false);
      onCreated(res.employee);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'EMPLOYEE_EXISTS') {
        const existing = (err.data as { employee?: EmployeeWithAttendance } | undefined)?.employee;
        if (existing) {
          setRemoteMatch(existing);
          return;
        }
      }
      setSubmitError(err instanceof Error ? err.message : 'Failed to create walk-in employee');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-5 text-primary" />
            Add Walk-In Employee
          </DialogTitle>
          <DialogDescription>
            Register an unscheduled walk-in attendee and immediately proceed to attendance check-in.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
          {submitError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="walkin-empId">Employee ID</Label>
              <Input
                id="walkin-empId"
                placeholder="e.g. W-1042"
                aria-invalid={Boolean(errors.empId)}
                {...register('empId')}
              />
              {errors.empId && (
                <p className="text-xs text-destructive font-medium">{errors.empId.message}</p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="walkin-cluster">Region</Label>
              {activeRegions.length > 0 ? (
                <Controller
                  control={control}
                  name="cluster"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="walkin-cluster" aria-invalid={Boolean(errors.cluster)}>
                        <SelectValue placeholder="Select region" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {activeRegions.map((region) => (
                            <SelectItem key={region.id} value={region.name}>
                              {region.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  )}
                />
              ) : (
                <Input
                  id="walkin-cluster"
                  placeholder="Region name"
                  aria-invalid={Boolean(errors.cluster)}
                  {...register('cluster')}
                />
              )}
              {errors.cluster && (
                <p className="text-xs text-destructive font-medium">{errors.cluster.message}</p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="walkin-name">Employee Full Name</Label>
            <Input
              id="walkin-name"
              placeholder="Enter employee name"
              aria-invalid={Boolean(errors.name)}
              {...register('name')}
            />
            {errors.name && (
              <p className="text-xs text-destructive font-medium">{errors.name.message}</p>
            )}
          </div>

          {matchedEmployee && (
            <Alert
              variant={
                hasAnyAttendance(matchedEmployee.attendanceRecord) ||
                !isEmployeeEligible(matchedEmployee)
                  ? 'destructive'
                  : 'warning'
              }
              className="flex-col items-stretch gap-2.5"
            >
              <div className="flex items-start gap-2.5">
                {hasAnyAttendance(matchedEmployee.attendanceRecord) ? (
                  <UserCheck className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="flex flex-col gap-1 min-w-0 flex-1">
                  <AlertTitle className="mb-0">
                    {hasAnyAttendance(matchedEmployee.attendanceRecord)
                      ? 'Employee Already Marked Present'
                      : 'Employee ID Already Exists in Roster'}
                  </AlertTitle>
                  <AlertDescription className="text-xs flex flex-col gap-1.5">
                    <span>
                      No new walk-in is needed. Use the existing record for{' '}
                      <span className="font-semibold text-foreground">{matchedEmployee.name}</span>{' '}
                      (<span className="font-mono">#{matchedEmployee.empId}</span>).
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      <Badge variant="outline" className="text-[11px]">
                        <MapPin className="size-3" aria-hidden="true" />
                        {matchedEmployee.cluster}
                      </Badge>
                      <Badge
                        variant={isEmployeeEligible(matchedEmployee) ? 'success' : 'destructive'}
                        className="text-[11px]"
                      >
                        {matchedEmployee.eligibility}
                      </Badge>
                      {matchedEmployee.isWalkIn && (
                        <Badge variant="secondary" className="text-[11px]">
                          Walk-In
                        </Badge>
                      )}
                      <Badge
                        variant={
                          hasAnyAttendance(matchedEmployee.attendanceRecord)
                            ? 'destructive'
                            : 'secondary'
                        }
                        className="text-[11px]"
                      >
                        {hasAnyAttendance(matchedEmployee.attendanceRecord)
                          ? `Marked by ${matchedEmployee.attendanceRecord?.markedByName}`
                          : 'Pending Check-In'}
                      </Badge>
                    </div>
                  </AlertDescription>
                </div>
              </div>
            </Alert>
          )}

          <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5">
            <span className="text-xs text-muted-foreground">
              Walk-ins are automatically marked as Not Eligible (Lunch Tokens only; add any
              accompanying children under Others).
            </span>
            <Badge variant="destructive">Not Eligible</Badge>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            {matchedEmployee ? (
              <Button
                type="button"
                variant={
                  hasAnyAttendance(matchedEmployee.attendanceRecord) ||
                  !isEmployeeEligible(matchedEmployee)
                    ? 'destructive'
                    : 'default'
                }
                onClick={handleUseExisting}
              >
                Use Existing Employee
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            ) : (
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
                    Creating...
                  </>
                ) : (
                  'Create & Check In'
                )}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
