import * as React from 'react';
import { AlertTriangle, UserCheck } from 'lucide-react';
import {
  countPresentMembers,
  hasAnyAttendance,
  isEmployeeEligible,
  type EmployeeWithAttendance,
} from '@markme/shared';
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
import { buttonVariants } from '@/components/ui/button';

export interface AttendanceWarningDialogsProps {
  eligibilityWarnEmp: EmployeeWithAttendance | null;
  alreadyMarkedWarnEmp: EmployeeWithAttendance | null;
  onDismissEligibility: () => void;
  onDismissAlreadyMarked: () => void;
  onProceed: (employee: EmployeeWithAttendance) => void;
}

export function useAttendanceSelection(onProceed: (employee: EmployeeWithAttendance) => void) {
  const [eligibilityWarnEmp, setEligibilityWarnEmp] =
    React.useState<EmployeeWithAttendance | null>(null);
  const [alreadyMarkedWarnEmp, setAlreadyMarkedWarnEmp] =
    React.useState<EmployeeWithAttendance | null>(null);

  const handleSelectEmployee = React.useCallback(
    (emp: EmployeeWithAttendance) => {
      if (hasAnyAttendance(emp.attendanceRecord)) {
        setAlreadyMarkedWarnEmp(emp);
        return;
      }

      if (!isEmployeeEligible(emp)) {
        setEligibilityWarnEmp(emp);
        return;
      }

      onProceed(emp);
    },
    [onProceed]
  );

  const warningDialogProps: AttendanceWarningDialogsProps = {
    eligibilityWarnEmp,
    alreadyMarkedWarnEmp,
    onDismissEligibility: () => setEligibilityWarnEmp(null),
    onDismissAlreadyMarked: () => setAlreadyMarkedWarnEmp(null),
    onProceed,
  };

  return {
    handleSelectEmployee,
    hasOpenWarning: Boolean(eligibilityWarnEmp || alreadyMarkedWarnEmp),
    warningDialogProps,
  };
}

export function AttendanceWarningDialogs({
  eligibilityWarnEmp,
  alreadyMarkedWarnEmp,
  onDismissEligibility,
  onDismissAlreadyMarked,
  onProceed,
}: AttendanceWarningDialogsProps) {
  return (
    <>
      {/* Eligibility Warning AlertDialog (Destructive Theming) */}
      <AlertDialog
        open={Boolean(eligibilityWarnEmp)}
        onOpenChange={(open) => {
          if (!open) onDismissEligibility();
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
                <AlertDialogCancel onClick={onDismissEligibility}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => {
                    const target = eligibilityWarnEmp;
                    onDismissEligibility();
                    onProceed(target);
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
          if (!open) onDismissAlreadyMarked();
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
                <AlertDialogCancel onClick={onDismissAlreadyMarked}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => {
                    const target = alreadyMarkedWarnEmp;
                    onDismissAlreadyMarked();
                    onProceed(target);
                  }}
                >
                  Edit Attendance
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
