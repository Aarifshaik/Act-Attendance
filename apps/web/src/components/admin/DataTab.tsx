import * as React from 'react';
import { toast } from 'sonner';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  resetEventSchema,
  type ImportPreviewResponse,
  type RegionRecord,
} from '@markme/shared';
import { dataApi } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Separator } from '@/components/ui/separator';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

interface DataTabProps {
  regions: RegionRecord[];
  onDataReloaded: () => Promise<void>;
}

export function DataTab({ regions, onDataReloaded }: DataTabProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [isUploading, setIsUploading] = React.useState(false);
  const [isCommitting, setIsCommitting] = React.useState(false);
  const [preview, setPreview] = React.useState<ImportPreviewResponse | null>(null);
  const [importError, setImportError] = React.useState<string | null>(null);

  const [csvCluster, setCsvCluster] = React.useState<string>('ALL');
  const [csvStatus, setCsvStatus] = React.useState<string>('ALL');
  const [busyDownload, setBusyDownload] = React.useState<string | null>(null);

  const [resetMode, setResetMode] = React.useState<'attendance_only' | 'full_event' | null>(null);
  const [resetConfirmation, setResetConfirmation] = React.useState('');
  const [resetError, setResetError] = React.useState<string | null>(null);
  const [isResetting, setIsResetting] = React.useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = React.useState(false);

  const handleFileSelected = async (file: File) => {
    setImportError(null);
    setIsUploading(true);
    try {
      const res = await dataApi.previewImport(file);
      setPreview(res);
      toast.success(`Parsed ${res.validRows} valid row(s) from ${res.filename}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse import file';
      setImportError(msg);
      toast.error('Import preview failed', { description: msg });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileSelected(file);
    }
  };

  const handleCommit = async (mode: 'merge' | 'replace') => {
    if (!preview) return;
    setIsCommitting(true);
    setImportError(null);
    try {
      const res = await dataApi.commitImport({
        previewId: preview.previewId,
        mode,
      });
      const addedNames = res.addedRegions ?? [];
      toast.success(`Imported ${res.importedCount} employees (${res.mode})`, {
        description:
          addedNames.length > 0
            ? `Added regions: ${addedNames.join(', ')}`
            : res.regionsAdded > 0
              ? `Added ${res.regionsAdded} new region(s)`
              : undefined,
      });
      setPreview(null);
      await onDataReloaded();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Commit failed';
      setImportError(msg);
      toast.error('Import commit failed', { description: msg });
    } finally {
      setIsCommitting(false);
    }
  };

  const handleDownload = async (key: string, fn: () => Promise<string>) => {
    setBusyDownload(key);
    try {
      const filename = await fn();
      toast.success(`Downloaded ${filename}`);
    } catch (err) {
      toast.error('Download failed', {
        description: err instanceof Error ? err.message : 'Unable to download file',
      });
    } finally {
      setBusyDownload(null);
    }
  };

  const handleConfirmReset = async () => {
    if (!resetMode) return;
    setResetError(null);

    const parsed = resetEventSchema.safeParse({
      mode: resetMode,
      confirmation: resetConfirmation.trim(),
    });

    if (!parsed.success) {
      setResetError(parsed.error.issues[0]?.message || 'Type RESET to confirm');
      return;
    }

    setIsResetting(true);
    try {
      await dataApi.resetEvent(parsed.data);
      toast.success(
        resetMode === 'attendance_only'
          ? 'Attendance records cleared'
          : 'Full event data reset completed'
      );
      setResetMode(null);
      setResetConfirmation('');
      await onDataReloaded();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Import Card */}
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="flex flex-col gap-1">
              <CardTitle className="flex items-center gap-2">
                <Upload className="size-5 text-primary" />
                Roster Import (CSV / Excel)
              </CardTitle>
              <CardDescription>
                Upload a CSV or XLSX roster file to preview rows, detected regions, and commit via
                Merge or Replace.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyDownload !== null}
                onClick={() =>
                  void handleDownload('tpl-csv', () => dataApi.downloadTemplate('csv'))
                }
              >
                <FileText data-icon="inline-start" />
                CSV Template
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyDownload !== null}
                onClick={() =>
                  void handleDownload('tpl-xlsx', () => dataApi.downloadTemplate('xlsx'))
                }
              >
                <FileSpreadsheet data-icon="inline-start" />
                XLSX Template
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {importError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertDescription>{importError}</AlertDescription>
            </Alert>
          )}

          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={cn(
              'rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer flex flex-col items-center justify-center gap-2',
              isDragging
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-primary/50 hover:bg-muted/30'
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelected(file);
                e.target.value = '';
              }}
            />
            <div className="size-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              {isUploading ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <Upload className="size-5" />
              )}
            </div>
            <div className="text-sm font-medium">
              {isUploading
                ? 'Parsing and validating file...'
                : 'Drop CSV or Excel file here, or click to browse'}
            </div>
            <p className="text-xs text-muted-foreground">
              Supports `.csv` and `.xlsx` employee master rosters
            </p>
          </div>

          {preview && (
            <div className="rounded-xl border border-border bg-muted/20 p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <CheckCircle2 className="size-5 text-status-success" />
                  <span className="font-semibold text-sm">{preview.filename}</span>
                  <Badge variant="outline">Total: {preview.totalRows}</Badge>
                  <Badge variant="success">Valid: {preview.validRows}</Badge>
                  <Badge variant="secondary">Eligible: {preview.eligibleCount}</Badge>
                  <Badge variant="warning">Not Eligible: {preview.ineligibleCount}</Badge>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPreview(null)}
                  disabled={isCommitting}
                >
                  Discard Preview
                </Button>
              </div>

              {preview.detectedRegions.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <span className="font-medium text-muted-foreground">Detected Regions:</span>
                  {preview.detectedRegions.map((reg) => (
                    <Badge key={reg} variant="outline">
                      {reg}
                    </Badge>
                  ))}
                </div>
              )}

              {preview.warnings.length > 0 && (
                <Alert variant="warning">
                  <AlertTriangle />
                  <div>
                    <AlertTitle>Import Warnings ({preview.warnings.length})</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4 text-xs flex flex-col gap-0.5">
                        {preview.warnings.slice(0, 8).map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                        {preview.warnings.length > 8 && (
                          <li className="list-none font-medium pt-0.5">
                            ...and {preview.warnings.length - 8} more warning(s)
                          </li>
                        )}
                      </ul>
                    </AlertDescription>
                  </div>
                </Alert>
              )}

              {preview.errors.length > 0 && (
                <Alert variant="destructive">
                  <AlertCircle />
                  <div>
                    <AlertTitle>Row Errors ({preview.errors.length})</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4 text-xs flex flex-col gap-0.5">
                        {preview.errors.slice(0, 8).map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                        {preview.errors.length > 8 && (
                          <li className="list-none font-medium pt-0.5">
                            ...and {preview.errors.length - 8} more error(s)
                          </li>
                        )}
                      </ul>
                    </AlertDescription>
                  </div>
                </Alert>
              )}

              {preview.sampleRows.length > 0 && (
                <div className="rounded-lg border border-border bg-card overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Emp ID</TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead>Region</TableHead>
                        <TableHead>Eligibility</TableHead>
                        <TableHead className="text-right">Expected</TableHead>
                        <TableHead className="text-right">Kids</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.sampleRows.map((row) => (
                        <TableRow key={row.empId}>
                          <TableCell className="font-mono text-xs">{row.empId}</TableCell>
                          <TableCell className="font-medium">{row.name}</TableCell>
                          <TableCell>{row.cluster}</TableCell>
                          <TableCell>
                            <Badge
                              variant={row.eligibility === 'Eligible' ? 'success' : 'warning'}
                            >
                              {row.eligibility}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.expectedCount}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.kids.length}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isCommitting || preview.validRows === 0}
                  onClick={() => void handleCommit('merge')}
                >
                  {isCommitting && <Loader2 className="animate-spin" data-icon="inline-start" />}
                  Commit (Merge)
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={isCommitting || preview.validRows === 0}
                  onClick={() => setConfirmReplaceOpen(true)}
                >
                  {isCommitting && <Loader2 className="animate-spin" data-icon="inline-start" />}
                  Commit (Replace All)
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Exports & Backup */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Download className="size-5 text-primary" />
              Export Attendance Reports
            </CardTitle>
            <CardDescription>
              Download full multi-sheet Excel workbooks or region/status filtered CSV reports.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Button
              type="button"
              onClick={() =>
                void handleDownload('export-xlsx', () => dataApi.downloadExcelExport())
              }
              disabled={busyDownload !== null}
              className="w-full justify-start"
            >
              {busyDownload === 'export-xlsx' ? (
                <Loader2 className="animate-spin" data-icon="inline-start" />
              ) : (
                <FileSpreadsheet data-icon="inline-start" />
              )}
              Export Multi-Sheet Excel (.xlsx)
            </Button>

            <Separator />

            <div className="flex flex-col gap-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Filtered CSV Export
              </span>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="export-cluster">Region</Label>
                  <Select value={csvCluster} onValueChange={setCsvCluster}>
                    <SelectTrigger id="export-cluster">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="ALL">All Regions</SelectItem>
                        {regions.map((r) => (
                          <SelectItem key={r.id} value={r.name}>
                            {r.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="export-status">Status</Label>
                  <Select value={csvStatus} onValueChange={setCsvStatus}>
                    <SelectTrigger id="export-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="ALL">All Statuses</SelectItem>
                        <SelectItem value="present">Present Only</SelectItem>
                        <SelectItem value="pending">Pending Only</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                disabled={busyDownload !== null}
                onClick={() =>
                  void handleDownload('export-csv', () =>
                    dataApi.downloadCsvExport({
                      cluster: csvCluster === 'ALL' ? undefined : csvCluster,
                      status: csvStatus === 'ALL' ? undefined : csvStatus,
                    })
                  )
                }
              >
                {busyDownload === 'export-csv' ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                ) : (
                  <FileText data-icon="inline-start" />
                )}
                Export Filtered CSV
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Database className="size-5 text-primary" />
                Database Backup
              </CardTitle>
              <CardDescription>
                Download a consistent snapshot of the live SQLite database (`.db`).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                type="button"
                variant="outline"
                disabled={busyDownload !== null}
                onClick={() => void handleDownload('backup', () => dataApi.downloadBackup())}
                className="w-full"
              >
                {busyDownload === 'backup' ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                ) : (
                  <Download data-icon="inline-start" />
                )}
                Download SQLite Backup (.db)
              </Button>
            </CardContent>
          </Card>

          <Card className="border-destructive/35">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="size-5" />
                Event Reset (Danger Zone)
              </CardTitle>
              <CardDescription>
                Clear attendance marks for a dry run or wipe the entire event dataset. Requires
                typing <span className="font-mono font-semibold text-foreground">RESET</span>.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setResetMode('attendance_only');
                  setResetConfirmation('');
                  setResetError(null);
                }}
              >
                <RotateCcw data-icon="inline-start" />
                Clear Attendance Only
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setResetMode('full_event');
                  setResetConfirmation('');
                  setResetError(null);
                }}
              >
                <Trash2 data-icon="inline-start" />
                Full Event Reset
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Event Reset Confirmation Dialog */}
      <Dialog
        open={Boolean(resetMode)}
        onOpenChange={(open) => {
          if (!open) setResetMode(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="size-5" />
              {resetMode === 'attendance_only'
                ? 'Clear Attendance Marks Only'
                : 'Full Event Reset'}
            </DialogTitle>
            <DialogDescription>
              {resetMode === 'attendance_only'
                ? 'This will remove all attendance check-ins while preserving the employee roster and regions.'
                : 'This will permanently delete all attendance records and employees from the event.'}{' '}
              Type <span className="font-mono font-bold text-foreground">RESET</span> below to
              confirm.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            {resetError && (
              <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>{resetError}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="reset-confirmation">Confirmation</Label>
              <Input
                id="reset-confirmation"
                placeholder="Type RESET"
                value={resetConfirmation}
                onChange={(e) => setResetConfirmation(e.target.value)}
                className="font-mono"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setResetMode(null)}
              disabled={isResetting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isResetting || resetConfirmation.trim() !== 'RESET'}
              onClick={() => void handleConfirmReset()}
            >
              {isResetting ? (
                <>
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                  Resetting...
                </>
              ) : (
                'Confirm Reset'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Replace All Confirmation */}
      <AlertDialog open={confirmReplaceOpen} onOpenChange={setConfirmReplaceOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace Entire Roster?</AlertDialogTitle>
            <AlertDialogDescription>
              Committing in <span className="font-semibold text-foreground">Replace All</span> mode
              will permanently delete all existing employees and their recorded attendance before
              importing {preview?.validRows ?? 0} row(s). Use Merge if you want to keep existing
              attendance.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmReplaceOpen(false);
                void handleCommit('replace');
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Replace All &amp; Import
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
