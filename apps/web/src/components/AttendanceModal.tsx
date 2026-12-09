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

interface OtherRow extends OtherPerson {
  uid: string;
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
}

let rowCounter = 0;
function nextRowUid(): string {
  rowCounter += 1;
  return `other-${rowCounter}-${Date.now()}`;
}

function buildDraftFromEmployee(emp: EmployeeWithAttendance): DraftState {
  const rec = emp.attendanceRecord;
  return {
    employee: rec?.employee ?? false,
    spouse: rec?.spouse ?? false,
    kid1: rec?.kid1 ?? false,
    kid2: rec?.kid2 ?? false,
    kid3: rec?.kid3 ?? false,
    kidNames: {
      kid1: rec?.kidNames?.kid1 ?? emp.kids[0]?.name ?? '',
      kid2: rec?.kidNames?.kid2 ?? emp.kids[1]?.name ?? '',
      kid3: rec?.kidNames?.kid3 ?? emp.kids[2]?.name ?? '',
    },
    others: (rec?.others ?? []).map((o) => ({
      uid: nextRowUid(),
      name: o.name,
      relation: o.relation,
    })),
  };
}

function formatDeltaAction(item: DeltaItem, singular: string, plural: string): string {
  if (item.type === 'issue') {
    return `Issue +${item.count} ${item.count === 1 ? singular : plural}`;
  }
  if (item.type === 'collect') {
    return `Collect ${item.count} ${item.count === 1 ? singular : plural}`;
  }
  return 'No Change (0)';
}

function deltaBadgeVariant(item: DeltaItem): 'success' | 'warning' | 'secondary' {
  if (item.type === 'issue') return 'success';
  if (item.type === 'collect') return 'warning';
  return 'secondary';
}

export function AttendanceModal({
  employee,
  open,
  onOpenChange,
  onSaved,
}: AttendanceModalProps) {
  const { user } = useAuth();
  const [baselineEmployee, setBaselineEmployee] =
    React.useState<EmployeeWithAttendance | null>(employee);
  const [draft, setDraft] = React.useState<DraftState | null>(
    employee ? buildDraftFromEmployee(employee) : null
  );
  const [clock, setClock] = React.useState<Date>(() => new Date());
  const [isSaving, setIsSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [conflictLatest, setConflictLatest] =
    React.useState<EmployeeWithAttendance | null>(null);
  const [issuancePopup, setIssuancePopup] = React.useState<{
    employee: EmployeeWithAttendance;
    delta: TokenBadgeDelta;
  } | null>(null);

  // Reset modal state whenever opened for a new employee
  React.useEffect(() => {
    if (open && employee) {
      setBaselineEmployee(employee);
      setDraft(buildDraftFromEmployee(employee));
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

  const livePresentCount = React.useMemo(() => {
    if (!draft) return 0;
    let count = 0;
    if (draft.employee) count++;
    if (draft.spouse) count++;
    if (draft.kid1 && draft.kidNames.kid1?.trim()) count++;
    if (draft.kid2 && draft.kidNames.kid2?.trim()) count++;
    if (draft.kid3 && draft.kidNames.kid3?.trim()) count++;
    count += draft.others.filter((o) => o.name.trim().length > 0).length;
    return count;
  }, [draft]);

  const liveDelta = React.useMemo(() => {
    if (!activeEmployee || !draft) return null;
    const cleanedOthers: OtherPerson[] = draft.others
      .filter((o) => o.name.trim().length > 0)
      .map((o) => ({ name: o.name.trim(), relation: o.relation.trim() }));
    return calculateTokenAndBadgeDelta(
      activeEmployee,
      {
        employee: draft.employee,
        spouse: draft.spouse,
        kid1: draft.kid1,
        kid2: draft.kid2,
        kid3: draft.kid3,
        kidNames: {
          kid1: draft.kidNames.kid1?.trim() || undefined,
          kid2: draft.kidNames.kid2?.trim() || undefined,
          kid3: draft.kidNames.kid3?.trim() || undefined,
        },
        others: cleanedOthers,
      },
      activeEmployee.attendanceRecord
    );
  }, [activeEmployee, draft]);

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
        others: [...prev.others, { uid: nextRowUid(), name: '', relation: '' }],
      };
    });
  };

  const handleUpdateOther = (uid: string, field: 'name' | 'relation', value: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        others: prev.others.map((row) => (row.uid === uid ? { ...row, [field]: value } : row)),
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

  const submitAttendance = async (forceOverwrite = false, overrideVersion?: number | null) => {
    if (!activeEmployee || !draft) return;
    setFormError(null);

    const preparedOthers: OtherPerson[] = draft.others
      .filter((o) => o.name.trim().length > 0 || o.relation.trim().length > 0)
      .map((o) => ({
        name: o.name.trim(),
        relation: o.relation.trim(),
      }));

    const payload = {
      employee: draft.employee,
      spouse: draft.spouse,
      kid1: draft.kid1,
      kid2: draft.kid2,
      kid3: draft.kid3,
      kidNames: {
        kid1: draft.kidNames.kid1?.trim() || undefined,
        kid2: draft.kidNames.kid2?.trim() || undefined,
        kid3: draft.kidNames.kid3?.trim() || undefined,
      },
      others: preparedOthers,
      expectedVersion:
        overrideVersion !== undefined
          ? overrideVersion
          : (activeEmployee.attendanceRecord?.version ?? null),
      forceOverwrite,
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
      onSaved(res.employee);
      onOpenChange(false);
      setIssuancePopup({
        employee: res.employee,
        delta: res.tokenBadgeDelta,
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

  return (
    <>
      <Dialog open={open && Boolean(activeEmployee && draft)} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl p-0 overflow-hidden gap-0">
          {activeEmployee && draft && (
            <>
              <div className="border-b border-border px-6 py-4 bg-muted/35">
                <DialogHeader>
                  <div className="flex items-center gap-2.5 flex-wrap pr-8">
                    <DialogTitle className="text-xl">{activeEmployee.name}</DialogTitle>
                    <Badge variant="outline" className="font-mono text-xs">
                      #{activeEmployee.empId}
                    </Badge>
                    <Badge variant={eligible ? 'success' : 'warning'}>
                      {activeEmployee.eligibility}
                    </Badge>
                    {activeEmployee.isWalkIn && <Badge variant="secondary">Walk-In</Badge>}
                  </div>
                  <DialogDescription className="flex items-center gap-3 text-xs pt-0.5">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5" />
                      {activeEmployee.cluster}
                    </span>
                    <span>•</span>
                    <span>Expected Quota: {activeEmployee.expectedCount}</span>
                    <span>•</span>
                    <span>Eligible Children: {activeEmployee.eligibleChildrenCount}</span>
                  </DialogDescription>
                </DialogHeader>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-0 max-h-[76vh] overflow-y-auto">
                {/* Left Column: Info, Live Preview & Conflict Banner */}
                <div className="md:col-span-5 bg-muted/20 border-b md:border-b-0 md:border-r border-border p-5 flex flex-col gap-4">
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
                        <div className="rounded-lg bg-muted/60 p-2.5 flex flex-col gap-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">Tokens</span>
                            <Badge variant={deltaBadgeVariant(liveDelta.tokens)}>
                              {formatDeltaAction(liveDelta.tokens, 'Token Set', 'Token Sets')}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">Child Badges</span>
                            <Badge variant={deltaBadgeVariant(liveDelta.badges)}>
                              {formatDeltaAction(liveDelta.badges, 'Badge', 'Badges')}
                            </Badge>
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {previousRecord && hasAnyAttendance(previousRecord) && (
                    <Card className="py-4 gap-2 shadow-none">
                      <CardHeader className="px-4 pb-0">
                        <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                          Previous Mark
                        </CardTitle>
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
                          <span>Headcount / Version</span>
                          <span className="font-mono text-foreground">
                            {countPresentMembers(previousRecord)} · v{previousRecord.version}
                          </span>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </div>

                {/* Right Column: Switches & Dynamic Others */}
                <div className="md:col-span-7 p-5 flex flex-col gap-5">
                  {formError && !conflictLatest && (
                    <Alert variant="destructive">
                      <AlertCircle />
                      <AlertDescription>{formError}</AlertDescription>
                    </Alert>
                  )}

                  {/* Core Employee & Spouse */}
                  <div className="flex flex-col gap-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Employee &amp; Spouse
                    </h4>

                    <div className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="size-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
                          <UserCheck className="size-4" />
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
                      <Switch
                        id="switch-employee"
                        aria-label="Employee present"
                        checked={draft.employee}
                        onCheckedChange={(checked) =>
                          setDraft((prev) => (prev ? { ...prev, employee: checked } : prev))
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="size-8 rounded-md bg-secondary text-secondary-foreground flex items-center justify-center shrink-0">
                          <Users className="size-4" />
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
                        onCheckedChange={(checked) =>
                          setDraft((prev) => (prev ? { ...prev, spouse: checked } : prev))
                        }
                      />
                    </div>
                  </div>

                  {/* Children 1..3 */}
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
                        <Baby className="size-3.5" />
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

                        return (
                          <div
                            key={key}
                            className="flex items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5"
                          >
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
                              <Input
                                id={`kid-name-${key}`}
                                aria-label={`${label} name`}
                                value={kidName}
                                onChange={(e) => handleKidNameChange(key, e.target.value)}
                                placeholder={`Enter ${label.toLowerCase()} name`}
                                className="h-8 text-sm"
                              />
                            </div>
                            <Switch
                              id={`switch-${key}`}
                              aria-label={`${label} present`}
                              checked={draft[key]}
                              disabled={!hasName}
                              onCheckedChange={(checked) =>
                                setDraft((prev) => (prev ? { ...prev, [key]: checked } : prev))
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Others (Ineligible) */}
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Others (Ineligible)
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
                        <Plus data-icon="inline-start" />
                        Add Other
                      </Button>
                    </div>

                    <AnimatePresence initial={false}>
                      {draft.others.length === 0 ? (
                        <p className="text-xs text-muted-foreground rounded-lg border border-dashed border-border px-4 py-3 text-center">
                          No additional guests added. Use &ldquo;Add Other&rdquo; for extra family
                          or ineligible guests.
                        </p>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {draft.others.map((other, idx) => (
                            <motion.div
                              key={other.uid}
                              initial={{ opacity: 0, height: 0, y: -6 }}
                              animate={{ opacity: 1, height: 'auto', y: 0 }}
                              exit={{ opacity: 0, height: 0, y: -6 }}
                              transition={SPRING_SNAPPY}
                              className="overflow-hidden"
                            >
                              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
                                <Input
                                  aria-label={`Other attendee ${idx + 1} name`}
                                  placeholder="Full name"
                                  value={other.name}
                                  onChange={(e) =>
                                    handleUpdateOther(other.uid, 'name', e.target.value)
                                  }
                                  className="h-8 bg-background flex-1"
                                />
                                <Input
                                  aria-label={`Other attendee ${idx + 1} relation`}
                                  placeholder="Relation (e.g. Parent)"
                                  value={other.relation}
                                  onChange={(e) =>
                                    handleUpdateOther(other.uid, 'relation', e.target.value)
                                  }
                                  className="h-8 bg-background w-36"
                                />
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label="Remove attendee"
                                  onClick={() => handleRemoveOther(other.uid)}
                                  className="text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                                >
                                  <Trash2 className="size-4" />
                                </Button>
                              </div>
                            </motion.div>
                          ))}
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
                  onClick={() => void submitAttendance(false)}
                  disabled={isSaving || livePresentCount === 0}
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="animate-spin" data-icon="inline-start" />
                      Saving...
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
        <AlertDialogContent className="max-w-md">
          {issuancePopup && (
            <>
              <AlertDialogHeader className="items-center text-center">
                <motion.div
                  initial={{ scale: 0.5, rotate: -10 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={SPRING_BOUNCY}
                  className="size-14 rounded-2xl bg-status-success-subtle text-status-success-foreground border border-status-success/30 flex items-center justify-center mb-1"
                >
                  <CheckCircle2 className="size-7" />
                </motion.div>
                <AlertDialogTitle>Token &amp; Badge Issuance</AlertDialogTitle>
                <AlertDialogDescription>
                  Attendance saved for{' '}
                  <span className="font-semibold text-foreground">
                    {issuancePopup.employee.name}
                  </span>{' '}
                  (#{issuancePopup.employee.empId}).
                </AlertDialogDescription>
              </AlertDialogHeader>

              <div className="grid grid-cols-2 gap-3 my-1">
                <div className="rounded-xl border border-border bg-muted/40 p-4 flex flex-col items-center text-center gap-2">
                  <div className="size-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                    <Ticket className="size-5" />
                  </div>
                  <span className="text-xs font-medium text-muted-foreground">Token Sets</span>
                  <Badge
                    variant={deltaBadgeVariant(issuancePopup.delta.tokens)}
                    className="text-sm px-3 py-1 font-semibold"
                  >
                    {formatDeltaAction(issuancePopup.delta.tokens, 'Token Set', 'Token Sets')}
                  </Badge>
                </div>

                <div className="rounded-xl border border-border bg-muted/40 p-4 flex flex-col items-center text-center gap-2">
                  <div className="size-9 rounded-lg bg-status-warning-subtle text-status-warning-foreground flex items-center justify-center">
                    <Award className="size-5" />
                  </div>
                  <span className="text-xs font-medium text-muted-foreground">
                    Eligible Child Badges
                  </span>
                  <Badge
                    variant={deltaBadgeVariant(issuancePopup.delta.badges)}
                    className="text-sm px-3 py-1 font-semibold"
                  >
                    {formatDeltaAction(issuancePopup.delta.badges, 'Badge', 'Badges')}
                  </Badge>
                </div>
              </div>

              <AlertDialogFooter className="sm:justify-center">
                <AlertDialogAction onClick={() => setIssuancePopup(null)} className="min-w-32">
                  Done
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
