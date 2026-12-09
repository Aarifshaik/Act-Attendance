import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Loader2, UserPlus } from 'lucide-react';
import {
  createWalkInSchema,
  type EmployeeWithAttendance,
  type RegionRecord,
} from '@markme/shared';
import { employeesApi } from '@/lib/api';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
  defaultCluster?: string | null;
  onCreated: (employee: EmployeeWithAttendance) => void;
}

export function WalkInModal({
  open,
  onOpenChange,
  regions,
  defaultCluster,
  onCreated,
}: WalkInModalProps) {
  const [submitError, setSubmitError] = React.useState<string | null>(null);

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
      eligibility: 'Not Eligible',
      eligibleChildrenCount: 0,
      expectedCount: 0,
      kids: [],
    },
  });

  React.useEffect(() => {
    if (open) {
      setSubmitError(null);
      reset({
        empId: '',
        name: '',
        cluster: resolvedDefaultCluster,
        eligibility: 'Not Eligible',
        eligibleChildrenCount: 0,
        expectedCount: 0,
        kids: [],
      });
    }
  }, [open, resolvedDefaultCluster, reset]);

  const onSubmit = async (values: WalkInFormOutput) => {
    setSubmitError(null);
    try {
      const res = await employeesApi.createWalkIn(values);
      onOpenChange(false);
      onCreated(res.employee);
    } catch (err) {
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

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="walkin-eligibility">Eligibility</Label>
              <Controller
                control={control}
                name="eligibility"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="walkin-eligibility">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="Not Eligible">Not Eligible</SelectItem>
                        <SelectItem value="Eligible">Eligible</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="walkin-expected">Expected Count</Label>
              <Input
                id="walkin-expected"
                type="number"
                min={0}
                max={10}
                aria-invalid={Boolean(errors.expectedCount)}
                {...register('expectedCount', {
                  setValueAs: (val) => {
                    if (val === '' || val === null || val === undefined) return 0;
                    const parsed = Number(val);
                    return Number.isNaN(parsed) ? 0 : parsed;
                  },
                })}
              />
              {errors.expectedCount && (
                <p className="text-xs text-destructive">{errors.expectedCount.message}</p>
              )}
            </div>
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
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                  Creating...
                </>
              ) : (
                'Create & Check In'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
