import * as React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Baby,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Ticket,
  Trash2,
  User,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  calculateTokenAndBadgeDelta,
  canHaveEligibleChildren,
  countPresentMembers,
  hasAnyAttendance,
  isEmployeeEligible,
  saveAttendanceSchema,
  type DeltaItem,
  type EmployeeWithAttendance,
  type KidNames,
  type OtherPerson,
  type TokenBadgeDelta,
} from '@markme/shared';
import {
  ApiError,
  attendanceApi,
  type VersionConflictPayload,
} from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { AnimatedNumber, SPRING_BOUNCY, SPRING_SNAPPY } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface OtherRow {
  uid: string;
  name: string;
  relation: string;
  age: string;
  ageBracketHint?: string;
}

interface KidSlotValidation {
  missingName?: string;
  untoggledSwitch?: string;
}

interface OtherRowValidation {
  name?: string;
  relation?: string;
  age?: string;
}

interface ValidationIssue {
  id: string;
  targetId: string;
  tooltipKey: string;
  message: string;
}

interface ValidationResult {
  noAttendees?: string;
  kids: Partial<Record<'kid1' | 'kid2' | 'kid3', KidSlotValidation>>;
  others: Record<string, OtherRowValidation>;
  issues: ValidationIssue[];
}

interface DraftState {
  employee: boolean;
  spouse: boolean;
  kid1: boolean;
  kid2: boolean;
  kid3: boolean;
  kidNames: KidNames;
  others: OtherRow[];
}

interface AttendanceModalProps {
  employee: EmployeeWithAttendance | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (employee: EmployeeWithAttendance) => void;
  onDeleted?: (empId: string) => void;
  checkedInRegion?: string | null;
}

let rowCounter = 0;
function nextRowUid(): string {
  rowCounter += 1;
  return `other-${rowCounter}-${Date.now()}`;
}

function buildDraftFromEmployee(emp: EmployeeWithAttendance): DraftState {
  const rec = emp.attendanceRecord;
  const allowChildren = canHaveEligibleChildren(emp);

  const others: OtherRow[] = (rec?.others ?? []).map((o, idx) => ({
    uid: nextRowUid(),
    name: o.name,
    relation: o.relation,
    age: typeof o.age === 'number' && Number.isFinite(o.age) ? String(o.age) : '',
    ageBracketHint:
      !allowChildren && emp.kids[idx]?.name?.trim().toLowerCase() === o.name.trim().toLowerCase()
        ? emp.kids[idx]?.ageBracket?.trim() || undefined
        : undefined,
  }));

  if (!allowChildren) {
    if (rec) {
      const legacyKidEntries: Array<{ present: boolean; name?: string; ageBracket?: string }> = [
        {
          present: rec.kid1,
          name: rec.kidNames?.kid1 ?? emp.kids[0]?.name,
          ageBracket: emp.kids[0]?.ageBracket,
        },
        {
          present: rec.kid2,
          name: rec.kidNames?.kid2 ?? emp.kids[1]?.name,
          ageBracket: emp.kids[1]?.ageBracket,
        },
        {
          present: rec.kid3,
          name: rec.kidNames?.kid3 ?? emp.kids[2]?.name,
          ageBracket: emp.kids[2]?.ageBracket,
        },
      ];
      for (const legacyKid of legacyKidEntries) {
        if (legacyKid.present && legacyKid.name?.trim()) {
          others.push({
            uid: nextRowUid(),
            name: legacyKid.name.trim(),
            relation: 'Kid',
            age: '',
            ageBracketHint: legacyKid.ageBracket?.trim() || undefined,
          });
        }
      }
    } else if (emp.kids.length > 0) {
      for (const kid of emp.kids) {
        const trimmedName = kid.name?.trim();
        if (trimmedName) {
          others.push({
            uid: nextRowUid(),
            name: trimmedName,
            relation: 'Kid',
            age: '',
            ageBracketHint: kid.ageBracket?.trim() || undefined,
          });
        }
      }
    }
  }

  return {
    employee: rec?.employee ?? false,
    spouse: rec?.spouse ?? false,
    kid1: allowChildren ? (rec?.kid1 ?? false) : false,
    kid2: allowChildren ? (rec?.kid2 ?? false) : false,
    kid3: allowChildren ? (rec?.kid3 ?? false) : false,
    kidNames: allowChildren
      ? {
          kid1: rec?.kidNames?.kid1 ?? emp.kids[0]?.name ?? '',
          kid2: rec?.kidNames?.kid2 ?? emp.kids[1]?.name ?? '',
          kid3: rec?.kidNames?.kid3 ?? emp.kids[2]?.name ?? '',
        }
      : { kid1: '', kid2: '', kid3: '' },
    others,
  };
}

function validateAttendanceDraft(
  draft: DraftState,
  employee: EmployeeWithAttendance,
  showChildrenSection: boolean,
  allowReset: boolean
): ValidationResult {
  const kids: ValidationResult['kids'] = {};
  const others: ValidationResult['others'] = {};
  const issues: ValidationIssue[] = [];

  if (showChildrenSection) {
    const slotDefs: Array<{ key: 'kid1' | 'kid2' | 'kid3'; label: string; idx: number }> = [
      { key: 'kid1', label: 'Child 1', idx: 0 },
      { key: 'kid2', label: 'Child 2', idx: 1 },
      { key: 'kid3', label: 'Child 3', idx: 2 },
    ];

    for (const { key, label, idx } of slotDefs) {
      const enteredName = (draft.kidNames[key] ?? '').trim();
      const masterName = (employee.kids[idx]?.name ?? '').trim();
      const isMarked = draft[key];

      if (isMarked && !enteredName) {
        const msg = `${label} is toggled present — enter child name.`;
        kids[key] = { ...kids[key], missingName: msg };
        issues.push({
          id: `issue-kid-name-${key}`,
          targetId: `kid-name-${key}`,
          tooltipKey: `kid-name-${key}`,
          message: msg,
        });
      } else if (!isMarked && enteredName && enteredName !== masterName) {
        const msg = `${label} name "${enteredName}" is entered — toggle present or clear the name.`;
        kids[key] = { ...kids[key], untoggledSwitch: msg };
        issues.push({
          id: `issue-kid-switch-${key}`,
          targetId: `switch-${key}`,
          tooltipKey: `switch-${key}`,
          message: msg,
        });
      }
    }
  }

  draft.others.forEach((other, idx) => {
    const rowErr: OtherRowValidation = {};
    const numLabel = `Other #${idx + 1}`;

    if (!other.name.trim()) {
      rowErr.name = `Enter full name for ${numLabel}.`;
      issues.push({
        id: `issue-other-name-${other.uid}`,
        targetId: `other-name-${other.uid}`,
        tooltipKey: `other-name-${other.uid}`,
        message: rowErr.name,
      });
    }
    if (!other.relation.trim()) {
      rowErr.relation = `Enter relation for ${other.name.trim() || numLabel}.`;
      issues.push({
        id: `issue-other-relation-${other.uid}`,
        targetId: `other-relation-${other.uid}`,
        tooltipKey: `other-relation-${other.uid}`,
        message: rowErr.relation,
      });
    }
    const ageTrimmed = other.age.trim();
    if (!ageTrimmed) {
      rowErr.age = `Enter age for ${other.name.trim() || numLabel} (0–120).`;
      issues.push({
        id: `issue-other-age-${other.uid}`,
        targetId: `other-age-${other.uid}`,
        tooltipKey: `other-age-${other.uid}`,
        message: rowErr.age,
      });
    } else {
      const parsedAge = Number(ageTrimmed);
      if (!Number.isInteger(parsedAge) || parsedAge < 0 || parsedAge > 120) {
        rowErr.age = `Age for ${other.name.trim() || numLabel} must be between 0 and 120.`;
        issues.push({
          id: `issue-other-age-${other.uid}`,
          targetId: `other-age-${other.uid}`,
          tooltipKey: `other-age-${other.uid}`,
          message: rowErr.age,
        });
      }
    }

    if (rowErr.name || rowErr.relation || rowErr.age) {
      others[other.uid] = rowErr;
    }
  });

  const anyMarkedKid =
    showChildrenSection &&
    ((draft.kid1 && Boolean(draft.kidNames.kid1?.trim())) ||
      (draft.kid2 && Boolean(draft.kidNames.kid2?.trim())) ||
      (draft.kid3 && Boolean(draft.kidNames.kid3?.trim())));
  const anyPresent =
    draft.employee ||
    draft.spouse ||
    anyMarkedKid ||
    draft.others.some((o) => o.name.trim().length > 0);

  let noAttendees: string | undefined;
  if (!anyPresent && !allowReset && issues.length === 0) {
    noAttendees = 'Select at least one attendee (Employee, Spouse, Child, or Other) before saving.';
    issues.push({
      id: 'issue-no-attendees',
      targetId: 'switch-employee',
      tooltipKey: 'switch-employee',
      message: noAttendees,
    });
  }

  return { noAttendees, kids, others, issues };
}

function formatDeltaAction(item: DeltaItem, singular: string, plural: string): string {
  if (item.type === 'issue') {
    return `Issue +${item.count} ${item.count === 1 ? singular : plural}`;
  }
  if (item.type === 'collect') {
    return `Take ${item.count} ${item.count === 1 ? singular : plural}`;
  }
  return 'No Change (0)';
}

function formatDeltaHeroNumber(item: DeltaItem): string {
  if (item.type === 'issue') return `+${item.count}`;
  if (item.type === 'collect') return `-${item.count}`;
  return '0';
}

function deltaAccentSurface(item: DeltaItem): {
  card: string;
  box: string;
  number: string;
  actionLabel: string;
} {
  if (item.type === 'issue') {
    return {
      card: 'border-status-success/35 bg-card',
      box: 'border-status-success/30 bg-status-success-subtle/75 text-status-success-foreground',
      number: 'text-status-success-foreground',
      actionLabel: 'Issue',
    };
  }
  if (item.type === 'collect') {
    return {
      card: 'border-destructive/35 bg-card',
      box: 'border-destructive/30 bg-destructive/10 text-destructive dark:text-red-400',
      number: 'text-destructive dark:text-red-400',
      actionLabel: 'Collect',
    };
  }
  return {
    card: 'border-border bg-card',
    box: 'border-border bg-muted/50 text-muted-foreground',
    number: 'text-muted-foreground',
    actionLabel: 'No Delta',
  };
}

function deltaBadgeVariant(item: DeltaItem): 'success' | 'destructive' | 'secondary' {
  if (item.type === 'issue') return 'success';
  if (item.type === 'collect') return 'destructive';
  return 'secondary';
}

export function AttendanceModal({
  employee,
  open,
  onOpenChange,
  onSaved,
  onDeleted,
  checkedInRegion = null,
}: AttendanceModalProps) {
  const { user } = useAuth();
  const [baselineEmployee, setBaselineEmployee] =
    React.useState<EmployeeWithAttendance | null>(employee);
  const [draft, setDraft] = React.useState<DraftState | null>(
    employee ? buildDraftFromEmployee(employee) : null
  );
  const [clock, setClock] = React.useState<Date>(() => new Date());
  const [isSaving, setIsSaving] = React.useState(false);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = React.useState(false);
  const [activeTooltipKey, setActiveTooltipKey] = React.useState<string | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [conflictLatest, setConflictLatest] =
    React.useState<EmployeeWithAttendance | null>(null);
  const [issuancePopup, setIssuancePopup] = React.useState<{
    employee: EmployeeWithAttendance;
    delta: TokenBadgeDelta;
    isReset: boolean;
    isDeleted: boolean;
  } | null>(null);
  const errorSummaryRef = React.useRef<HTMLDivElement | null>(null);

  // Reset modal state whenever opened for a new employee
  React.useEffect(() => {
    if (open && employee) {
      setBaselineEmployee(employee);
      setDraft(buildDraftFromEmployee(employee));
      setHasAttemptedSubmit(false);
      setActiveTooltipKey(null);
      setFormError(null);
      setConflictLatest(null);
      setIsSaving(false);
    }
  }, [open, employee]);

  // Live ticking clock while modal is open
  React.useEffect(() => {
    if (!open) return;
    setClock(new Date());
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, [open]);

  const activeEmployee = baselineEmployee ?? employee;
  const showChildrenSection = activeEmployee ? canHaveEligibleChildren(activeEmployee) : false;
  const allowReset = Boolean(activeEmployee && hasAnyAttendance(activeEmployee.attendanceRecord));

  const liveValidation = React.useMemo<ValidationResult>(() => {
    if (!draft || !activeEmployee) {
      return { kids: {}, others: {}, issues: [] };
    }
    return validateAttendanceDraft(draft, activeEmployee, showChildrenSection, allowReset);
  }, [draft, activeEmployee, showChildrenSection, allowReset]);

  const visibleValidation: ValidationResult = hasAttemptedSubmit
    ? liveValidation
    : { kids: {}, others: {}, issues: [] };

  const livePresentCount = React.useMemo(() => {
    if (!draft) return 0;
    let count = 0;
    if (draft.employee) count++;
    if (draft.spouse) count++;
    if (showChildrenSection) {
      if (draft.kid1 && draft.kidNames.kid1?.trim()) count++;
      if (draft.kid2 && draft.kidNames.kid2?.trim()) count++;
      if (draft.kid3 && draft.kidNames.kid3?.trim()) count++;
    }
    count += draft.others.filter((o) => o.name.trim().length > 0).length;
    return count;
  }, [draft, showChildrenSection]);

  const liveDelta = React.useMemo(() => {
    if (!activeEmployee || !draft) return null;
    const cleanedOthers: OtherPerson[] = draft.others
      .filter((o) => o.name.trim().length > 0)
      .map((o) => {
        const trimmedAge = o.age.trim();
        const parsedAge = trimmedAge.length > 0 ? Number(trimmedAge) : undefined;
        return {
          name: o.name.trim(),
          relation: o.relation.trim(),
          ...(parsedAge !== undefined && Number.isInteger(parsedAge) ? { age: parsedAge } : {}),
        };
      });
    return calculateTokenAndBadgeDelta(
      activeEmployee,
      {
        employee: draft.employee,
        spouse: draft.spouse,
        kid1: showChildrenSection ? draft.kid1 : false,
        kid2: showChildrenSection ? draft.kid2 : false,
        kid3: showChildrenSection ? draft.kid3 : false,
        kidNames: showChildrenSection
          ? {
              kid1: draft.kidNames.kid1?.trim() || undefined,
              kid2: draft.kidNames.kid2?.trim() || undefined,
              kid3: draft.kidNames.kid3?.trim() || undefined,
            }
          : {},
        others: cleanedOthers,
      },
      activeEmployee.attendanceRecord
    );
  }, [activeEmployee, draft, showChildrenSection]);

  const handleKidNameChange = (key: 'kid1' | 'kid2' | 'kid3', value: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const trimmed = value.trim();
      return {
        ...prev,
        [key]: trimmed.length === 0 ? false : prev[key],
        kidNames: {
          ...prev.kidNames,
          [key]: value,
        },
      };
    });
  };

  const handleAddOther = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        others: [...prev.others, { uid: nextRowUid(), name: '', relation: '', age: '' }],
      };
    });
  };

  const handleUpdateOther = (uid: string, field: 'name' | 'relation' | 'age', value: string) => {
    const nextValue = field === 'age' ? value.replace(/[^0-9]/g, '') : value;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        others: prev.others.map((row) =>
          row.uid === uid ? { ...row, [field]: nextValue } : row
        ),
      };
    });
  };

  const handleRemoveOther = (uid: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        others: prev.others.filter((row) => row.uid !== uid),
      };
    });
  };

  const focusFieldById = (targetId: string, tooltipKey: string) => {
    setActiveTooltipKey(tooltipKey);
    const el = document.getElementById(targetId);
    if (el) {
      el.focus();
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  };

  const handleResetAllSelections = () => {
    if (!activeEmployee) return;
    setActiveTooltipKey(null);
    setDraft({
      employee: false,
      spouse: false,
      kid1: false,
      kid2: false,
      kid3: false,
      kidNames: showChildrenSection
        ? {
            kid1: activeEmployee.kids[0]?.name ?? '',
            kid2: activeEmployee.kids[1]?.name ?? '',
            kid3: activeEmployee.kids[2]?.name ?? '',
          }
        : { kid1: '', kid2: '', kid3: '' },
      others: [],
    });
  };

  const submitAttendance = async (forceOverwrite = false, overrideVersion?: number | null) => {
    if (!activeEmployee || !draft) return;
    setFormError(null);
    setHasAttemptedSubmit(true);

    const check = validateAttendanceDraft(draft, activeEmployee, showChildrenSection, allowReset);
    if (check.issues.length > 0) {
      const firstIssue = check.issues[0];
      setActiveTooltipKey(firstIssue.tooltipKey);
      requestAnimationFrame(() => {
        errorSummaryRef.current?.focus();
      });
      return;
    }

    const preparedOthers: OtherPerson[] = draft.others.map((o) => ({
      name: o.name.trim(),
      relation: o.relation.trim(),
      age: Number(o.age.trim()),
    }));

    const payload = {
      employee: draft.employee,
      spouse: draft.spouse,
      kid1: showChildrenSection ? draft.kid1 : false,
      kid2: showChildrenSection ? draft.kid2 : false,
      kid3: showChildrenSection ? draft.kid3 : false,
      kidNames: showChildrenSection
        ? {
            kid1: draft.kidNames.kid1?.trim() || undefined,
            kid2: draft.kidNames.kid2?.trim() || undefined,
            kid3: draft.kidNames.kid3?.trim() || undefined,
          }
        : {},
      others: preparedOthers,
      expectedVersion:
        overrideVersion !== undefined
          ? overrideVersion
          : (activeEmployee.attendanceRecord?.version ?? null),
      forceOverwrite,
      ...(checkedInRegion ? { checkedInRegion } : {}),
    };

    const parsed = saveAttendanceSchema.safeParse(payload);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Please check the attendance selections.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await attendanceApi.save(activeEmployee.empId, parsed.data);
      setConflictLatest(null);
      setHasAttemptedSubmit(false);
      setActiveTooltipKey(null);
      if (res.deleted || res.visible === false) {
        onDeleted?.(activeEmployee.empId);
      } else {
        onSaved(res.employee);
      }
      onOpenChange(false);
      setIssuancePopup({
        employee: res.employee,
        delta: res.tokenBadgeDelta,
        isReset: Boolean(res.reset),
        isDeleted: Boolean(res.deleted),
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'VERSION_CONFLICT') {
        const conflictData = err.data as VersionConflictPayload | undefined;
        if (conflictData?.latest) {
          setConflictLatest(conflictData.latest);
          setFormError(
            'This attendance record was updated by another desk while you were editing.'
          );
          return;
        }
      }
      setFormError(err instanceof Error ? err.message : 'Failed to save attendance');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadLatest = () => {
    if (!conflictLatest) return;
    setBaselineEmployee(conflictLatest);
    setDraft(buildDraftFromEmployee(conflictLatest));
    setConflictLatest(null);
    setFormError(null);
    onSaved(conflictLatest);
  };

  const handleForceOverwrite = () => {
    const latestVersion = conflictLatest?.attendanceRecord?.version ?? null;
    void submitAttendance(true, latestVersion);
  };

  const kidSlots: Array<{
    key: 'kid1' | 'kid2' | 'kid3';
    label: string;
    index: number;
  }> = [
    { key: 'kid1', label: 'Child 1', index: 0 },
    { key: 'kid2', label: 'Child 2', index: 1 },
    { key: 'kid3', label: 'Child 3', index: 2 },
  ];

  const eligible = activeEmployee ? isEmployeeEligible(activeEmployee) : false;
  const previousRecord = activeEmployee?.attendanceRecord ?? null;
  const isResetting = allowReset && livePresentCount === 0;
  const effectiveCheckInRegion =
    checkedInRegion ?? previousRecord?.checkedInRegion ?? null;
  const isRegionChange = Boolean(
    previousRecord?.regionChange ||
      (checkedInRegion &&
        activeEmployee &&
        checkedInRegion.trim().toLowerCase() !== activeEmployee.cluster.trim().toLowerCase())
  );

  return (
    <TooltipProvider delayDuration={150}>
      <Dialog open={open && Boolean(activeEmployee && draft)} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-5xl p-0 overflow-hidden gap-0">
          {activeEmployee && draft && (
            <>
              <div className="border-b border-border px-6 py-4 bg-muted/35">
                <DialogHeader>
                  <div className="flex items-center gap-2.5 flex-wrap pr-8">
                    <DialogTitle className="text-xl">{activeEmployee.name}</DialogTitle>
                    <Badge variant="outline" className="font-mono text-xs">
                      #{activeEmployee.empId}
                    </Badge>
                    <Badge variant={eligible ? 'success' : 'destructive'}>
                      {activeEmployee.eligibility}
                    </Badge>
                    {activeEmployee.isWalkIn && <Badge variant="secondary">Walk-In</Badge>}
                    {isRegionChange && (
                      <Badge variant="warning">
                        Region Change
                        {effectiveCheckInRegion ? ` • ${effectiveCheckInRegion}` : ''}
                      </Badge>
                    )}
                  </div>
                  <DialogDescription className="flex items-center gap-3 text-xs pt-0.5">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5" aria-hidden="true" />
                      {activeEmployee.cluster}
                    </span>
                    <span>•</span>
                    <span>Expected Quota: {activeEmployee.expectedCount}</span>
                    <span>•</span>
                    <span>Eligible Children: {activeEmployee.eligibleChildrenCount}</span>
                  </DialogDescription>
                </DialogHeader>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-0 max-h-[calc(100vh-10rem)] overflow-y-auto scroll-py-4">
                {/* Left Column: Info, Live Preview & Conflict Banner */}
                <div className="md:col-span-4 bg-muted/20 border-b md:border-b-0 md:border-r border-border p-5 flex flex-col gap-4">
                  {conflictLatest && (
                    <Alert variant="warning" className="flex-col items-stretch gap-3">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                        <div className="flex flex-col gap-1">
                          <AlertTitle className="mb-0">Version Conflict (409)</AlertTitle>
                          <AlertDescription className="text-xs">
                            Updated by{' '}
                            <span className="font-semibold">
                              {conflictLatest.attendanceRecord?.markedByName || 'another user'}
                            </span>{' '}
                            (v{conflictLatest.attendanceRecord?.version ?? 0},{' '}
                            {countPresentMembers(conflictLatest.attendanceRecord)} present).
                          </AlertDescription>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={handleLoadLatest}
                          disabled={isSaving}
                          className="flex-1"
                        >
                          <RefreshCw data-icon="inline-start" />
                          Load Latest
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={handleForceOverwrite}
                          disabled={isSaving}
                          className="flex-1"
                        >
                          Force Overwrite
                        </Button>
                      </div>
                    </Alert>
                  )}

                  <Card className="py-4 gap-3 shadow-none">
                    <CardHeader className="px-4 pb-0">
                      <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                        Live Desk Preview
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="px-4 flex flex-col gap-3 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
                          <User className="size-3.5" />
                          Marked By
                        </span>
                        <span className="font-medium text-xs truncate max-w-[160px]">
                          {user?.displayName || 'Desk Operator'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
                          <Clock className="size-3.5" />
                          Desk Clock
                        </span>
                        <span className="font-mono text-xs tabular-nums">
                          {clock.toLocaleTimeString()}
                        </span>
                      </div>

                      <Separator />

                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-muted-foreground">
                          Present Count
                        </span>
                        <span className="text-2xl font-bold text-primary">
                          <AnimatedNumber value={livePresentCount} />
                        </span>
                      </div>

                      {liveDelta && (
                        <div className="rounded-lg bg-muted/60 p-2.5 flex flex-col gap-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground font-medium">
                              Lunch Tokens
                            </span>
                            <Badge variant={deltaBadgeVariant(liveDelta.tokens)}>
                              {formatDeltaAction(liveDelta.tokens, 'Lunch Token', 'Lunch Tokens')}
                            </Badge>
                          </div>
                          <Separator />
                          <div className="flex flex-col gap-1.5">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              Kids Tokens
                            </span>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-muted-foreground">Snacks Tokens</span>
                              <Badge variant={deltaBadgeVariant(liveDelta.badges)}>
                                {formatDeltaAction(
                                  liveDelta.badges,
                                  'Snacks Token',
                                  'Snacks Tokens'
                                )}
                              </Badge>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-muted-foreground">Wrist Bands</span>
                              <Badge variant={deltaBadgeVariant(liveDelta.badges)}>
                                {formatDeltaAction(liveDelta.badges, 'Wrist Band', 'Wrist Bands')}
                              </Badge>
                            </div>
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {previousRecord && hasAnyAttendance(previousRecord) && (
                    <Card className="py-4 gap-2 shadow-none border-destructive/40 bg-destructive/8">
                      <CardHeader className="px-4 pb-0 flex flex-row items-center justify-between gap-2">
                        <CardTitle className="text-xs uppercase tracking-wider text-destructive font-semibold">
                          Already Marked
                        </CardTitle>
                        <Badge variant="destructive" className="text-[10px] px-2 py-0">
                          v{previousRecord.version}
                        </Badge>
                      </CardHeader>
                      <CardContent className="px-4 text-xs flex flex-col gap-1.5 text-muted-foreground">
                        <div className="flex justify-between">
                          <span>Operator</span>
                          <span className="font-medium text-foreground">
                            {previousRecord.markedByName}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Time</span>
                          <span className="font-mono">
                            {new Date(previousRecord.markedAt).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Headcount</span>
                          <span className="font-mono text-foreground font-semibold">
                            {countPresentMembers(previousRecord)}
                          </span>
                        </div>
                        {previousRecord.regionChange && previousRecord.checkedInRegion && (
                          <div className="flex justify-between">
                            <span>Checked in at</span>
                            <span className="font-medium text-foreground">
                              {previousRecord.checkedInRegion}
                            </span>
                          </div>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleResetAllSelections}
                          disabled={isSaving || livePresentCount === 0}
                          className="mt-1.5 w-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          Clear All Attendees
                        </Button>
                      </CardContent>
                    </Card>
                  )}
                </div>

                {/* Right Column: Switches & Dynamic Others */}
                <div className="md:col-span-8 p-5 flex flex-col gap-5">
                  {isResetting && (
                    <Alert variant="destructive">
                      <AlertTriangle aria-hidden="true" />
                      <div>
                        <AlertTitle>
                          {activeEmployee.isWalkIn
                            ? 'Walk-In Will Be Removed'
                            : 'Attendance Will Be Reset'}
                        </AlertTitle>
                        <AlertDescription className="text-xs">
                          {activeEmployee.isWalkIn
                            ? 'All attendees are deselected. Saving will reset attendance and delete this walk-in employee record.'
                            : 'All attendees are deselected. Saving will clear this attendance record and return the employee to Pending.'}
                        </AlertDescription>
                      </div>
                    </Alert>
                  )}

                  {!eligible && (
                    <Alert variant="destructive">
                      <AlertTriangle aria-hidden="true" />
                      <div>
                        <AlertTitle>Not Eligible — Lunch Tokens Only</AlertTitle>
                        <AlertDescription className="text-xs">
                          {activeEmployee.isWalkIn
                            ? 'Walk-in attendees are marked Not Eligible. Add accompanying children or guests under Others.'
                            : 'This employee is Not Eligible for Kids Tokens. Add accompanying children or guests under Others.'}
                        </AlertDescription>
                      </div>
                    </Alert>
                  )}

                  {formError && !conflictLatest && (
                    <Alert variant="destructive">
                      <AlertCircle aria-hidden="true" />
                      <AlertDescription>{formError}</AlertDescription>
                    </Alert>
                  )}

                  {visibleValidation.issues.length > 0 && (
                    <Alert
                      ref={errorSummaryRef}
                      tabIndex={-1}
                      variant="destructive"
                      className="flex-col items-stretch gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-destructive"
                    >
                      <div className="flex items-center gap-2">
                        <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                        <AlertTitle className="mb-0 text-sm">
                          Complete required fields before saving ({visibleValidation.issues.length})
                        </AlertTitle>
                      </div>
                      <AlertDescription>
                        <ul className="list-disc pl-5 text-xs flex flex-col gap-1">
                          {visibleValidation.issues.map((issue) => (
                            <li key={issue.id}>
                              <button
                                type="button"
                                onClick={() => focusFieldById(issue.targetId, issue.tooltipKey)}
                                className="text-left underline underline-offset-2 hover:opacity-80 cursor-pointer"
                              >
                                {issue.message}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}

                  {/* Core Employee & Spouse */}
                  <div className="flex flex-col gap-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Employee &amp; Spouse
                    </h4>

                    <div
                      className={cn(
                        'flex items-center justify-between rounded-lg border bg-card px-4 py-3 transition-colors',
                        visibleValidation.noAttendees ? 'border-destructive ring-1 ring-destructive/20' : 'border-border'
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="size-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
                          <UserCheck className="size-4" aria-hidden="true" />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <Label htmlFor="switch-employee" className="cursor-pointer font-medium">
                            Employee Present
                          </Label>
                          <span className="text-xs text-muted-foreground truncate">
                            {activeEmployee.name}
                          </span>
                        </div>
                      </div>
                      <Tooltip
                        open={
                          Boolean(visibleValidation.noAttendees) &&
                          activeTooltipKey === 'switch-employee'
                        }
                        onOpenChange={(isOpen) => {
                          if (visibleValidation.noAttendees) {
                            setActiveTooltipKey(isOpen ? 'switch-employee' : null);
                          }
                        }}
                      >
                        <TooltipTrigger asChild>
                          <span className="inline-flex shrink-0">
                            <Switch
                              id="switch-employee"
                              aria-label="Employee present"
                              aria-invalid={Boolean(visibleValidation.noAttendees)}
                              checked={draft.employee}
                              onCheckedChange={(checked) => {
                                setActiveTooltipKey(null);
                                setDraft((prev) => (prev ? { ...prev, employee: checked } : prev));
                              }}
                            />
                          </span>
                        </TooltipTrigger>
                        {visibleValidation.noAttendees && (
                          <TooltipContent variant="destructive" side="left">
                            {visibleValidation.noAttendees}
                          </TooltipContent>
                        )}
                      </Tooltip>
                    </div>

                    <div
                      className={cn(
                        'flex items-center justify-between rounded-lg border bg-card px-4 py-3 transition-colors',
                        visibleValidation.noAttendees ? 'border-destructive/60' : 'border-border'
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="size-8 rounded-md bg-secondary text-secondary-foreground flex items-center justify-center shrink-0">
                          <Users className="size-4" aria-hidden="true" />
                        </div>
                        <div className="flex flex-col">
                          <Label htmlFor="switch-spouse" className="cursor-pointer font-medium">
                            Spouse Present
                          </Label>
                          <span className="text-xs text-muted-foreground">
                            Partner / spouse check-in
                          </span>
                        </div>
                      </div>
                      <Switch
                        id="switch-spouse"
                        aria-label="Spouse present"
                        checked={draft.spouse}
                        onCheckedChange={(checked) => {
                          setActiveTooltipKey(null);
                          setDraft((prev) => (prev ? { ...prev, spouse: checked } : prev));
                        }}
                      />
                    </div>
                  </div>

                  {/* Children 1..3 (Only for Eligible employees with eligible children > 0) */}
                  {showChildrenSection && (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
                          <Baby className="size-3.5" aria-hidden="true" />
                          Children (Up to 3)
                        </h4>
                        <span className="text-[11px] text-muted-foreground">
                          Enter child name to enable switch
                        </span>
                      </div>

                      <div className="flex flex-col gap-2.5">
                        {kidSlots.map(({ key, label, index }) => {
                          const kidMeta = activeEmployee.kids[index];
                          const kidName = draft.kidNames[key] ?? '';
                          const hasName = kidName.trim().length > 0;
                          const ageBracket = kidMeta?.ageBracket?.trim() || '';
                          const isOver14 = ageBracket.toLowerCase() === 'above 14 years';
                          const kidErr = visibleValidation.kids[key];
                          const nameErr = kidErr?.missingName;
                          const switchErr = kidErr?.untoggledSwitch;
                          const nameTooltipKey = `kid-name-${key}`;
                          const switchTooltipKey = `switch-${key}`;

                          return (
                            <div
                              key={key}
                              className={cn(
                                'flex flex-col gap-1.5 rounded-lg border bg-card px-3.5 py-2.5 transition-colors',
                                nameErr || switchErr
                                  ? 'border-destructive ring-1 ring-destructive/20'
                                  : 'border-border'
                              )}
                            >
                              <div className="flex items-center gap-3">
                                <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <Label
                                      htmlFor={`kid-name-${key}`}
                                      className="text-xs font-semibold text-muted-foreground"
                                    >
                                      {label}
                                    </Label>
                                    {ageBracket && (
                                      <Badge
                                        variant={isOver14 ? 'warning' : 'outline'}
                                        className="text-[11px] px-2 py-0"
                                      >
                                        {ageBracket}
                                      </Badge>
                                    )}
                                  </div>
                                  <Tooltip
                                    open={Boolean(nameErr) && activeTooltipKey === nameTooltipKey}
                                    onOpenChange={(isOpen) => {
                                      if (nameErr) {
                                        setActiveTooltipKey(isOpen ? nameTooltipKey : null);
                                      }
                                    }}
                                  >
                                    <TooltipTrigger asChild>
                                      <Input
                                        id={`kid-name-${key}`}
                                        aria-label={`${label} name`}
                                        aria-invalid={Boolean(nameErr)}
                                        aria-describedby={nameErr ? `error-${key}` : undefined}
                                        value={kidName}
                                        onChange={(e) => {
                                          setActiveTooltipKey(null);
                                          handleKidNameChange(key, e.target.value);
                                        }}
                                        placeholder={`Enter ${label.toLowerCase()} name`}
                                        className="h-8 text-sm"
                                      />
                                    </TooltipTrigger>
                                    {nameErr && (
                                      <TooltipContent variant="destructive" side="top">
                                        {nameErr}
                                      </TooltipContent>
                                    )}
                                  </Tooltip>
                                </div>
                                <Tooltip
                                  open={Boolean(switchErr) && activeTooltipKey === switchTooltipKey}
                                  onOpenChange={(isOpen) => {
                                    if (switchErr) {
                                      setActiveTooltipKey(isOpen ? switchTooltipKey : null);
                                    }
                                  }}
                                >
                                  <TooltipTrigger asChild>
                                    <span className="inline-flex shrink-0">
                                      <Switch
                                        id={`switch-${key}`}
                                        aria-label={`${label} present`}
                                        aria-invalid={Boolean(switchErr)}
                                        aria-describedby={switchErr ? `error-${key}` : undefined}
                                        checked={draft[key]}
                                        disabled={!hasName}
                                        className={cn(
                                          switchErr && 'ring-2 ring-destructive ring-offset-2 ring-offset-card'
                                        )}
                                        onCheckedChange={(checked) => {
                                          setActiveTooltipKey(null);
                                          setDraft((prev) => (prev ? { ...prev, [key]: checked } : prev));
                                        }}
                                      />
                                    </span>
                                  </TooltipTrigger>
                                  {switchErr && (
                                    <TooltipContent variant="destructive" side="left">
                                      {switchErr}
                                    </TooltipContent>
                                  )}
                                </Tooltip>
                              </div>
                              {(nameErr || switchErr) && (
                                <p id={`error-${key}`} className="text-xs text-destructive font-medium">
                                  {nameErr || switchErr}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Others (Lunch Tokens Only) */}
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Others (Lunch Tokens Only)
                        </h4>
                        <Badge variant="warning" className="text-[11px] px-2 py-0">
                          {draft.others.filter((o) => o.name.trim().length > 0).length}
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleAddOther}
                        disabled={draft.others.length >= 20}
                      >
                        <Plus data-icon="inline-start" aria-hidden="true" />
                        Add Other
                      </Button>
                    </div>

                    <AnimatePresence initial={false}>
                      {draft.others.length === 0 ? (
                        <p className="text-xs text-muted-foreground rounded-lg border border-dashed border-border px-4 py-3 text-center">
                          {showChildrenSection
                            ? 'No additional guests added. Use "Add Other" for extra family, additional children, or guests (Lunch Tokens only).'
                            : 'No additional guests added. Use "Add Other" for accompanying children or extra guests (Lunch Tokens only).'}
                        </p>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {draft.others.map((other, idx) => {
                            const rowErr = visibleValidation.others[other.uid];
                            const hasRowError = Boolean(
                              rowErr?.name || rowErr?.relation || rowErr?.age
                            );
                            const nameKey = `other-name-${other.uid}`;
                            const relationKey = `other-relation-${other.uid}`;
                            const ageKey = `other-age-${other.uid}`;

                            return (
                              <motion.div
                                key={other.uid}
                                initial={{ opacity: 0, height: 0, y: -6 }}
                                animate={{ opacity: 1, height: 'auto', y: 0 }}
                                exit={{ opacity: 0, height: 0, y: -6 }}
                                transition={SPRING_SNAPPY}
                                className="overflow-hidden"
                              >
                                <div
                                  className={cn(
                                    'flex flex-col gap-1.5 rounded-lg border bg-muted/30 p-2.5 transition-colors',
                                    hasRowError
                                      ? 'border-destructive ring-1 ring-destructive/20'
                                      : 'border-border'
                                  )}
                                >
                                  {other.ageBracketHint && (
                                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                      <span>Master Age Group:</span>
                                      <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                        {other.ageBracketHint}
                                      </Badge>
                                    </div>
                                  )}
                                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                    <Tooltip
                                      open={Boolean(rowErr?.name) && activeTooltipKey === nameKey}
                                      onOpenChange={(isOpen) => {
                                        if (rowErr?.name) {
                                          setActiveTooltipKey(isOpen ? nameKey : null);
                                        }
                                      }}
                                    >
                                      <TooltipTrigger asChild>
                                        <Input
                                          id={nameKey}
                                          aria-label={`Other attendee ${idx + 1} name`}
                                          aria-invalid={Boolean(rowErr?.name)}
                                          aria-describedby={
                                            hasRowError ? `error-other-${other.uid}` : undefined
                                          }
                                          placeholder="Full name"
                                          value={other.name}
                                          onChange={(e) => {
                                            setActiveTooltipKey(null);
                                            handleUpdateOther(other.uid, 'name', e.target.value);
                                          }}
                                          className="h-9 bg-background flex-1 min-w-[200px]"
                                        />
                                      </TooltipTrigger>
                                      {rowErr?.name && (
                                        <TooltipContent variant="destructive" side="top">
                                          {rowErr.name}
                                        </TooltipContent>
                                      )}
                                    </Tooltip>

                                    <Tooltip
                                      open={
                                        Boolean(rowErr?.relation) &&
                                        activeTooltipKey === relationKey
                                      }
                                      onOpenChange={(isOpen) => {
                                        if (rowErr?.relation) {
                                          setActiveTooltipKey(isOpen ? relationKey : null);
                                        }
                                      }}
                                    >
                                      <TooltipTrigger asChild>
                                        <Input
                                          id={relationKey}
                                          aria-label={`Other attendee ${idx + 1} relation`}
                                          aria-invalid={Boolean(rowErr?.relation)}
                                          aria-describedby={
                                            hasRowError ? `error-other-${other.uid}` : undefined
                                          }
                                          placeholder="Relation (e.g. Kid)"
                                          value={other.relation}
                                          onChange={(e) => {
                                            setActiveTooltipKey(null);
                                            handleUpdateOther(other.uid, 'relation', e.target.value);
                                          }}
                                          className="h-9 bg-background w-full sm:w-44"
                                        />
                                      </TooltipTrigger>
                                      {rowErr?.relation && (
                                        <TooltipContent variant="destructive" side="top">
                                          {rowErr.relation}
                                        </TooltipContent>
                                      )}
                                    </Tooltip>

                                    <Tooltip
                                      open={Boolean(rowErr?.age) && activeTooltipKey === ageKey}
                                      onOpenChange={(isOpen) => {
                                        if (rowErr?.age) {
                                          setActiveTooltipKey(isOpen ? ageKey : null);
                                        }
                                      }}
                                    >
                                      <TooltipTrigger asChild>
                                        <Input
                                          id={ageKey}
                                          type="text"
                                          inputMode="numeric"
                                          maxLength={3}
                                          aria-label={`Other attendee ${idx + 1} age`}
                                          aria-invalid={Boolean(rowErr?.age)}
                                          aria-describedby={
                                            hasRowError ? `error-other-${other.uid}` : undefined
                                          }
                                          placeholder="Age"
                                          value={other.age}
                                          onChange={(e) => {
                                            setActiveTooltipKey(null);
                                            handleUpdateOther(other.uid, 'age', e.target.value);
                                          }}
                                          className="h-9 bg-background w-20 tabular-nums"
                                        />
                                      </TooltipTrigger>
                                      {rowErr?.age && (
                                        <TooltipContent variant="destructive" side="top">
                                          {rowErr.age}
                                        </TooltipContent>
                                      )}
                                    </Tooltip>

                                    <Button
                                      type="button"
                                      size="icon-sm"
                                      variant="ghost"
                                      aria-label="Remove attendee"
                                      onClick={() => {
                                        setActiveTooltipKey(null);
                                        handleRemoveOther(other.uid);
                                      }}
                                      className="text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                                    >
                                      <Trash2 className="size-4" aria-hidden="true" />
                                    </Button>
                                  </div>
                                  {hasRowError && (
                                    <p
                                      id={`error-other-${other.uid}`}
                                      className="text-xs text-destructive font-medium"
                                    >
                                      {[rowErr?.name, rowErr?.relation, rowErr?.age]
                                        .filter(Boolean)
                                        .join(' ')}
                                    </p>
                                  )}
                                </div>
                              </motion.div>
                            );
                          })}
                        </div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>

              <DialogFooter className="border-t border-border px-6 py-4 bg-muted/20">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  disabled={isSaving}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant={isResetting ? 'destructive' : 'default'}
                  onClick={() => void submitAttendance(false)}
                  disabled={isSaving}
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="animate-spin" data-icon="inline-start" />
                      Saving...
                    </>
                  ) : isResetting ? (
                    <>
                      <Trash2 data-icon="inline-start" />
                      {activeEmployee.isWalkIn ? 'Reset & Delete Walk-In' : 'Reset Attendance'}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 data-icon="inline-start" />
                      Save Attendance
                    </>
                  )}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Celebratory Token & Badge Issuance AlertDialog */}
      <AlertDialog
        open={Boolean(issuancePopup)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setIssuancePopup(null);
        }}
      >
        <AlertDialogContent className="sm:max-w-[620px] p-0 overflow-hidden gap-0 border-border/80">
          {issuancePopup && (() => {
            const lunchStyle = deltaAccentSurface(issuancePopup.delta.tokens);
            const kidsStyle = deltaAccentSurface(issuancePopup.delta.badges);
            const kidsItems = [
              {
                key: 'snacks',
                label: 'Snacks',
                actionText: formatDeltaAction(
                  issuancePopup.delta.badges,
                  'Snacks Token',
                  'Snacks Tokens'
                ),
              },
              {
                key: 'bands',
                label: 'Bands',
                actionText: formatDeltaAction(
                  issuancePopup.delta.badges,
                  'Wrist Band',
                  'Wrist Bands'
                ),
              },
            ];

            return (
              <>
                <AlertDialogHeader className="items-center text-center bg-gradient-to-b from-status-success-subtle/55 via-status-success-subtle/20 to-transparent px-6 pt-6 pb-4 border-b border-border/60">
                  <motion.div
                    initial={{ scale: 0.5, rotate: -10 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={SPRING_BOUNCY}
                    className="size-14 rounded-2xl bg-status-success-subtle text-status-success-foreground border border-status-success/35 shadow-sm flex items-center justify-center mb-1.5"
                  >
                    <CheckCircle2 className="size-7" aria-hidden="true" />
                  </motion.div>
                  <AlertDialogTitle className="text-xl font-bold tracking-tight">
                    {issuancePopup.isReset
                      ? issuancePopup.isDeleted
                        ? 'Walk-In Removed'
                        : 'Attendance Reset'
                      : 'Token Issuance'}
                  </AlertDialogTitle>
                  <AlertDialogDescription className="flex flex-wrap items-center justify-center gap-1.5 text-sm">
                    <span>
                      {issuancePopup.isReset
                        ? issuancePopup.isDeleted
                          ? 'Attendance reset & walk-in deleted for'
                          : 'Attendance reset to Pending for'
                        : 'Attendance saved for'}
                    </span>
                    <span className="font-semibold text-foreground">
                      {issuancePopup.employee.name}
                    </span>
                    <span className="inline-flex items-center rounded-md border border-border bg-background/80 px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground">
                      #{issuancePopup.employee.empId}
                    </span>
                  </AlertDialogDescription>
                </AlertDialogHeader>

                <div className="px-6 py-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Lunch Tokens Card */}
                  <div
                    className={cn(
                      'min-w-0 rounded-2xl border p-4 flex flex-col justify-between gap-3.5 shadow-xs',
                      lunchStyle.card
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="size-10 rounded-xl bg-primary/12 text-primary border border-primary/20 flex items-center justify-center shrink-0">
                        <Ticket className="size-5" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-sm font-semibold text-foreground leading-tight">
                          Lunch Tokens
                        </span>
                        <span className="text-xs text-muted-foreground">All attendees</span>
                      </div>
                    </div>

                    <div
                      className={cn(
                        'rounded-xl border px-4 py-3.5 flex flex-col items-center justify-center gap-1 text-center',
                        lunchStyle.box
                      )}
                    >
                      <span
                        className={cn(
                          'text-4xl font-extrabold tracking-tight tabular-nums leading-none',
                          lunchStyle.number
                        )}
                      >
                        {formatDeltaHeroNumber(issuancePopup.delta.tokens)}
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider opacity-80">
                        {lunchStyle.actionLabel}
                      </span>
                    </div>

                    <Badge
                      variant={deltaBadgeVariant(issuancePopup.delta.tokens)}
                      className="w-full justify-center whitespace-normal text-center leading-snug text-xs px-3 py-1 font-semibold"
                    >
                      {formatDeltaAction(issuancePopup.delta.tokens, 'Lunch Token', 'Lunch Tokens')}
                    </Badge>
                  </div>

                  {/* Kids Tokens Card */}
                  <div
                    className={cn(
                      'min-w-0 rounded-2xl border p-4 flex flex-col justify-between gap-3.5 shadow-xs',
                      kidsStyle.card
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="size-10 rounded-xl bg-status-warning-subtle text-status-warning-foreground border border-status-warning/25 flex items-center justify-center shrink-0">
                        <Award className="size-5" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-sm font-semibold text-foreground leading-tight">
                          Kids Tokens
                        </span>
                        <span className="text-xs text-muted-foreground">Eligible kids only</span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2.5 min-w-0">
                      {kidsItems.map((item) => (
                        <div
                          key={item.key}
                          className={cn(
                            'rounded-xl border px-3 py-2 flex items-center justify-between gap-2.5 min-w-0',
                            kidsStyle.box
                          )}
                        >
                          <div className="flex flex-col items-start gap-1 min-w-0 flex-1">
                            <span className="text-[11px] font-semibold uppercase tracking-wider opacity-80">
                              {item.label}
                            </span>
                            <Badge
                              variant={deltaBadgeVariant(issuancePopup.delta.badges)}
                              className="max-w-full whitespace-normal text-left leading-tight text-[11px] font-semibold px-2.5 py-0.5"
                            >
                              {item.actionText}
                            </Badge>
                          </div>
                          <div className="min-w-11 h-10 px-2 rounded-lg bg-background/80 dark:bg-card/80 border border-current/15 flex items-center justify-center shrink-0">
                            <span
                              className={cn(
                                'text-2xl font-extrabold tracking-tight tabular-nums leading-none',
                                kidsStyle.number
                              )}
                            >
                              {formatDeltaHeroNumber(issuancePopup.delta.badges)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <AlertDialogFooter className="border-t border-border/60 bg-muted/20 px-6 py-4 sm:justify-center">
                  <AlertDialogAction
                    onClick={() => setIssuancePopup(null)}
                    className="w-full sm:w-auto sm:min-w-44 h-10 font-semibold shadow-sm cursor-pointer"
                  >
                    Done
                  </AlertDialogAction>
                </AlertDialogFooter>
              </>
            );
          })()}
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
}
