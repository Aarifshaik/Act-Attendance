import * as React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createUserSchema,
  regionSchema,
  updateUserSchema,
  type RegionRecord,
  type UserRecord,
} from '@markme/shared';
import { regionsApi, usersApi } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

type CreateUserInput = z.input<typeof createUserSchema>;
type CreateUserOutput = z.output<typeof createUserSchema>;

interface UsersRegionsTabProps {
  regions: RegionRecord[];
  onRegionsChanged: () => Promise<void>;
}

export function UsersRegionsTab({ regions, onRegionsChanged }: UsersRegionsTabProps) {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = React.useState<UserRecord[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = React.useState(true);
  const [usersError, setUsersError] = React.useState<string | null>(null);

  const [isUserModalOpen, setIsUserModalOpen] = React.useState(false);
  const [editingUser, setEditingUser] = React.useState<UserRecord | null>(null);
  const [deletingUser, setDeletingUser] = React.useState<UserRecord | null>(null);

  const [newRegionName, setNewRegionName] = React.useState('');
  const [regionError, setRegionError] = React.useState<string | null>(null);
  const [isAddingRegion, setIsAddingRegion] = React.useState(false);
  const [editingRegion, setEditingRegion] = React.useState<RegionRecord | null>(null);
  const [editRegionName, setEditRegionName] = React.useState('');
  const [deletingRegion, setDeletingRegion] = React.useState<RegionRecord | null>(null);
  const regionInputRef = React.useRef<HTMLInputElement | null>(null);

  const fetchUsers = React.useCallback(async () => {
    setIsLoadingUsers(true);
    setUsersError(null);
    try {
      const res = await usersApi.list();
      setUsers(res.users);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setIsLoadingUsers(false);
    }
  }, []);

  React.useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const handleToggleUserActive = async (target: UserRecord, isActive: boolean) => {
    try {
      const res = await usersApi.update(target.id, { isActive });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? res.user : u)));
      toast.success(`${res.user.displayName} ${isActive ? 'activated' : 'deactivated'}`);
    } catch (err) {
      toast.error('Failed to update user', {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUser) return;
    try {
      await usersApi.remove(deletingUser.id);
      setUsers((prev) => prev.filter((u) => u.id !== deletingUser.id));
      toast.success(`Deleted user ${deletingUser.username}`);
    } catch (err) {
      toast.error('Failed to delete user', {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingUser(null);
    }
  };

  const handleAddRegion = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegionError(null);
    const parsed = regionSchema.safeParse({ name: newRegionName, isActive: true });
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid region name';
      setRegionError(msg);
      toast.error(msg);
      regionInputRef.current?.focus();
      return;
    }

    setIsAddingRegion(true);
    try {
      const res = await regionsApi.create(parsed.data);
      toast.success(`Region "${res.region.name}" added`);
      setNewRegionName('');
      await onRegionsChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to add region';
      setRegionError(msg);
      toast.error('Failed to add region', {
        description: msg,
      });
    } finally {
      setIsAddingRegion(false);
    }
  };

  const handleToggleRegionActive = async (region: RegionRecord, isActive: boolean) => {
    try {
      await regionsApi.update(region.id, { isActive });
      toast.success(`Region "${region.name}" ${isActive ? 'activated' : 'deactivated'}`);
      await onRegionsChanged();
    } catch (err) {
      toast.error('Failed to update region', {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleRenameRegion = async () => {
    if (!editingRegion) return;
    const trimmed = editRegionName.trim();
    if (!trimmed) {
      toast.error('Region name is required');
      return;
    }
    try {
      await regionsApi.update(editingRegion.id, { name: trimmed });
      toast.success(`Region renamed to "${trimmed}"`);
      setEditingRegion(null);
      await Promise.all([onRegionsChanged(), fetchUsers()]);
    } catch (err) {
      toast.error('Failed to rename region', {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleDeleteRegion = async () => {
    if (!deletingRegion) return;
    try {
      await regionsApi.remove(deletingRegion.id);
      toast.success(`Region "${deletingRegion.name}" deleted`);
      await Promise.all([onRegionsChanged(), fetchUsers()]);
    } catch (err) {
      toast.error('Failed to delete region', {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingRegion(null);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Users CRUD */}
      <Card className="xl:col-span-7">
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardTitle className="flex items-center gap-2">
                <Users className="size-5 text-primary" />
                Operators &amp; Administrators
              </CardTitle>
              <CardDescription>
                Manage kiosk operator accounts, assigned regions, passwords, and active status.
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEditingUser(null);
                setIsUserModalOpen(true);
              }}
            >
              <UserPlus data-icon="inline-start" />
              New User
            </Button>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {usersError && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertDescription>{usersError}</AlertDescription>
            </Alert>
          )}

          <div className="rounded-lg border border-border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Assigned Regions</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingUsers ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                      Loading users...
                    </TableCell>
                  </TableRow>
                ) : users.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                      No users found.
                    </TableCell>
                  </TableRow>
                ) : (
                  users.map((u) => {
                    const isSelf = currentUser?.id === u.id;
                    return (
                      <TableRow key={u.id}>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="font-medium text-sm">{u.displayName}</span>
                            <span className="font-mono text-xs text-muted-foreground">
                              @{u.username}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={u.role === 'admin' ? 'default' : 'secondary'}>
                            <Shield className="size-3" />
                            {u.role}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {u.role === 'admin' ? (
                            <Badge variant="outline" className="text-[11px]">
                              All Regions
                            </Badge>
                          ) : u.assignedRegions.length === 0 ? (
                            <span className="text-xs text-destructive">None assigned</span>
                          ) : (
                            <div className="flex flex-wrap gap-1 max-w-[220px]">
                              {u.assignedRegions.map((name) => (
                                <Badge key={name} variant="secondary" className="text-[11px]">
                                  {name}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Switch
                            aria-label={`Toggle active for ${u.username}`}
                            checked={u.isActive}
                            disabled={isSelf}
                            onCheckedChange={(checked) => void handleToggleUserActive(u, checked)}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Edit ${u.username}`}
                              onClick={() => {
                                setEditingUser(u);
                                setIsUserModalOpen(true);
                              }}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Delete ${u.username}`}
                              disabled={isSelf}
                              onClick={() => setDeletingUser(u)}
                              className="text-destructive hover:text-destructive hover:bg-destructive/10"
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Dynamic Regions CRUD */}
      <Card className="xl:col-span-5 h-fit">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MapPin className="size-5 text-primary" />
            Event Regions
          </CardTitle>
          <CardDescription>
            Configure dynamic event locations used for desk scoping and walk-in registration.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {regionError && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{regionError}</AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleAddRegion} className="flex items-center gap-2">
            <Input
              ref={regionInputRef}
              aria-label="New region name"
              aria-invalid={Boolean(regionError)}
              placeholder="Add region (e.g. Hyderabad)"
              value={newRegionName}
              onChange={(e) => {
                setRegionError(null);
                setNewRegionName(e.target.value);
              }}
            />
            <Button type="submit" disabled={isAddingRegion}>
              {isAddingRegion ? (
                <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden="true" />
              ) : (
                <Plus data-icon="inline-start" aria-hidden="true" />
              )}
              Add
            </Button>
          </form>

          <div className="rounded-lg border border-border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Region</TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {regions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="h-20 text-center text-muted-foreground">
                      No regions configured yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  regions.map((region) => (
                    <TableRow key={region.id}>
                      <TableCell className="font-medium">{region.name}</TableCell>
                      <TableCell>
                        <Switch
                          aria-label={`Toggle active for ${region.name}`}
                          checked={region.isActive}
                          onCheckedChange={(checked) =>
                            void handleToggleRegionActive(region, checked)
                          }
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Rename ${region.name}`}
                            onClick={() => {
                              setEditingRegion(region);
                              setEditRegionName(region.name);
                            }}
                          >
                            <Pencil className="size-4" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Delete ${region.name}`}
                            onClick={() => setDeletingRegion(region)}
                            className="text-destructive hover:text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Create / Edit User Dialog */}
      <UserFormDialog
        open={isUserModalOpen}
        onOpenChange={setIsUserModalOpen}
        editingUser={editingUser}
        currentUserId={currentUser?.id ?? null}
        regions={regions}
        onSaved={(savedUser) => {
          setUsers((prev) => {
            const exists = prev.some((u) => u.id === savedUser.id);
            return exists
              ? prev.map((u) => (u.id === savedUser.id ? savedUser : u))
              : [savedUser, ...prev];
          });
        }}
      />

      {/* Delete User Confirmation */}
      <AlertDialog
        open={Boolean(deletingUser)}
        onOpenChange={(open) => {
          if (!open) setDeletingUser(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete User Account</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete{' '}
              <span className="font-semibold text-foreground">{deletingUser?.displayName}</span>{' '}
              (@{deletingUser?.username})? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleDeleteUser()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete User
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Rename Region Dialog */}
      <Dialog
        open={Boolean(editingRegion)}
        onOpenChange={(open) => {
          if (!open) setEditingRegion(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename Region</DialogTitle>
            <DialogDescription>Update the region name.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleRenameRegion();
            }}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-region-name">Region Name</Label>
              <Input
                id="edit-region-name"
                value={editRegionName}
                onChange={(e) => setEditRegionName(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingRegion(null)}>
                Cancel
              </Button>
              <Button type="submit">Save Name</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Region Confirmation */}
      <AlertDialog
        open={Boolean(deletingRegion)}
        onOpenChange={(open) => {
          if (!open) setDeletingRegion(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Region</AlertDialogTitle>
            <AlertDialogDescription>
              Remove region{' '}
              <span className="font-semibold text-foreground">{deletingRegion?.name}</span>?
              Existing employee records referencing this region keep their cluster string.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleDeleteRegion()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete Region
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const editUserFormSchema = updateUserSchema
  .extend({
    displayName: z.string().trim().min(1, 'Display name is required').max(100),
    password: z
      .string()
      .refine((val) => val === '' || val.length >= 6, 'Password must be at least 6 characters')
      .optional(),
    role: z.enum(['admin', 'kiosk']),
    regionIds: z.array(z.number().int().positive()).max(500),
    isActive: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (data.role === 'kiosk' && data.regionIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select at least one region for a kiosk user',
        path: ['regionIds'],
      });
    }
  });

type EditUserFormValues = z.infer<typeof editUserFormSchema>;

function RegionMultiSelect({
  idPrefix,
  regions,
  selectedIds,
  onChange,
  error,
}: {
  idPrefix: string;
  regions: RegionRecord[];
  selectedIds: number[];
  onChange: (nextIds: number[]) => void;
  error?: string;
}) {
  const [filter, setFilter] = React.useState('');
  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds]);

  const filteredRegions = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return regions;
    return regions.filter((r) => r.name.toLowerCase().includes(q));
  }, [regions, filter]);

  const toggleRegion = (id: number) => {
    if (selectedSet.has(id)) {
      onChange(selectedIds.filter((item) => item !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const selectAll = () => {
    onChange(regions.map((r) => r.id));
  };

  const clearAll = () => {
    onChange([]);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={`${idPrefix}-region-filter`}>
          Assigned Regions{' '}
          <span className="text-xs font-normal text-muted-foreground">
            ({selectedIds.length} selected)
          </span>
        </Label>
        {regions.length > 0 && (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={selectAll}
              disabled={selectedIds.length === regions.length}
            >
              Select all
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={clearAll}
              disabled={selectedIds.length === 0}
            >
              Clear
            </Button>
          </div>
        )}
      </div>

      {regions.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
          No regions configured yet. Add regions in the Event Regions panel first.
        </p>
      ) : (
        <div
          className={
            error
              ? 'rounded-lg border border-destructive bg-background/60 p-2 flex flex-col gap-1.5'
              : 'rounded-lg border border-border bg-background/60 p-2 flex flex-col gap-1.5'
          }
        >
          {regions.length > 5 && (
            <div className="relative">
              <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                id={`${idPrefix}-region-filter`}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter regions..."
                className="h-7 pl-8 text-xs"
              />
            </div>
          )}

          <div
            role="group"
            aria-label="Assigned Regions"
            className="max-h-40 overflow-y-auto flex flex-col gap-1"
          >
            {filteredRegions.length === 0 ? (
              <span className="px-2 py-1.5 text-xs text-muted-foreground">
                No regions match "{filter}".
              </span>
            ) : (
              filteredRegions.map((region) => {
                const checked = selectedSet.has(region.id);
                const checkboxId = `${idPrefix}-region-${region.id}`;
                return (
                  <label
                    key={region.id}
                    htmlFor={checkboxId}
                    className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm cursor-pointer hover:bg-muted/70 transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRegion(region.id)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden="true"
                        className={
                          checked
                            ? 'size-4 rounded border border-primary bg-primary text-primary-foreground flex items-center justify-center shrink-0'
                            : 'size-4 rounded border border-input bg-background flex items-center justify-center shrink-0'
                        }
                      >
                        {checked && <Check className="size-3" />}
                      </span>
                      <span className="truncate">{region.name}</span>
                    </span>
                    {!region.isActive && (
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                        Inactive
                      </Badge>
                    )}
                  </label>
                );
              })
            )}
          </div>
        </div>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function UserFormDialog({
  open,
  onOpenChange,
  editingUser,
  currentUserId,
  regions,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingUser: UserRecord | null;
  currentUserId: number | null;
  regions: RegionRecord[];
  onSaved: (user: UserRecord) => void;
}) {
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [showCreatePassword, setShowCreatePassword] = React.useState(false);
  const [showEditPassword, setShowEditPassword] = React.useState(false);
  const isEditing = Boolean(editingUser);
  const isEditingSelf = Boolean(editingUser && currentUserId !== null && editingUser.id === currentUserId);

  const createForm = useForm<CreateUserInput, unknown, CreateUserOutput>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      username: '',
      password: '',
      displayName: '',
      role: 'kiosk',
      regionIds: [],
      isActive: true,
    },
  });

  const editForm = useForm<EditUserFormValues>({
    resolver: zodResolver(editUserFormSchema),
    defaultValues: {
      displayName: '',
      password: '',
      role: 'kiosk',
      regionIds: [],
      isActive: true,
    },
  });

  const createRole = createForm.watch('role');
  const editRole = editForm.watch('role');

  React.useEffect(() => {
    if (!open) return;
    setSubmitError(null);
    setShowCreatePassword(false);
    setShowEditPassword(false);
    if (editingUser) {
      editForm.reset({
        displayName: editingUser.displayName,
        password: '',
        role: editingUser.role,
        regionIds: editingUser.assignedRegionIds,
        isActive: editingUser.isActive,
      });
    } else {
      createForm.reset({
        username: '',
        password: '',
        displayName: '',
        role: 'kiosk',
        regionIds: [],
        isActive: true,
      });
    }
  }, [open, editingUser, createForm, editForm]);

  const handleCreateSubmit = async (values: CreateUserOutput) => {
    setSubmitError(null);
    try {
      const res = await usersApi.create({
        ...values,
        regionIds: values.role === 'kiosk' ? values.regionIds : [],
      });
      toast.success(`Created user ${res.user.username}`);
      onSaved(res.user);
      onOpenChange(false);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const handleEditSubmit = async (values: EditUserFormValues) => {
    if (!editingUser) return;
    setSubmitError(null);
    try {
      const res = await usersApi.update(editingUser.id, {
        displayName: values.displayName,
        role: values.role,
        regionIds: values.role === 'kiosk' ? values.regionIds : [],
        isActive: values.isActive,
        password: values.password ? values.password : undefined,
      });
      toast.success(`Updated ${res.user.displayName}`);
      onSaved(res.user);
      onOpenChange(false);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to update user');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? `Edit User (@${editingUser?.username})` : 'Create User Account'}
          </DialogTitle>
          <DialogDescription>
            {isEditing
              ? 'Update operator profile, assigned regions, or set a new password.'
              : 'Create a kiosk operator or administrator account.'}
          </DialogDescription>
        </DialogHeader>

        {submitError && (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        )}

        {isEditing ? (
          <form
            onSubmit={editForm.handleSubmit(handleEditSubmit)}
            className="flex flex-col gap-4"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-user-displayName">Display Name</Label>
              <Input
                id="edit-user-displayName"
                aria-invalid={Boolean(editForm.formState.errors.displayName)}
                {...editForm.register('displayName')}
              />
              {editForm.formState.errors.displayName && (
                <p className="text-xs text-destructive">
                  {editForm.formState.errors.displayName.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-user-password">Reset Password (optional)</Label>
              <InputGroup>
                <InputGroupInput
                  id="edit-user-password"
                  type={showEditPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Leave blank to keep current password"
                  aria-invalid={Boolean(editForm.formState.errors.password)}
                  {...editForm.register('password')}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label={showEditPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showEditPassword}
                    onClick={() => setShowEditPassword((prev) => !prev)}
                  >
                    {showEditPassword ? <EyeOff /> : <Eye />}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {editForm.formState.errors.password && (
                <p className="text-xs text-destructive">
                  {editForm.formState.errors.password.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-user-role">Role</Label>
              <Controller
                control={editForm.control}
                name="role"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isEditingSelf}
                  >
                    <SelectTrigger id="edit-user-role">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="kiosk">Kiosk</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            {editRole === 'kiosk' ? (
              <Controller
                control={editForm.control}
                name="regionIds"
                render={({ field }) => (
                  <RegionMultiSelect
                    idPrefix="edit-user"
                    regions={regions}
                    selectedIds={field.value}
                    onChange={field.onChange}
                    error={editForm.formState.errors.regionIds?.message}
                  />
                )}
              />
            ) : (
              <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Administrators automatically have access to all regions.
              </div>
            )}

            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
              <Label htmlFor="edit-user-active" className="cursor-pointer">
                Account Active
              </Label>
              <Controller
                control={editForm.control}
                name="isActive"
                render={({ field }) => (
                  <Switch
                    id="edit-user-active"
                    checked={Boolean(field.value)}
                    disabled={isEditingSelf}
                    onCheckedChange={field.onChange}
                  />
                )}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={editForm.formState.isSubmitting}>
                {editForm.formState.isSubmitting ? 'Saving...' : 'Save Changes'}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <form
            onSubmit={createForm.handleSubmit(handleCreateSubmit)}
            className="flex flex-col gap-4"
            noValidate
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="create-user-username">Username</Label>
              <Input
                id="create-user-username"
                placeholder="e.g. desk.vijayawada"
                aria-invalid={Boolean(createForm.formState.errors.username)}
                {...createForm.register('username')}
              />
              {createForm.formState.errors.username && (
                <p className="text-xs text-destructive">
                  {createForm.formState.errors.username.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="create-user-displayName">Display Name</Label>
              <Input
                id="create-user-displayName"
                placeholder="e.g. Vijayawada Desk 1"
                aria-invalid={Boolean(createForm.formState.errors.displayName)}
                {...createForm.register('displayName')}
              />
              {createForm.formState.errors.displayName && (
                <p className="text-xs text-destructive">
                  {createForm.formState.errors.displayName.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="create-user-password">Password</Label>
              <InputGroup>
                <InputGroupInput
                  id="create-user-password"
                  type={showCreatePassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Minimum 6 characters"
                  aria-invalid={Boolean(createForm.formState.errors.password)}
                  {...createForm.register('password')}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    aria-label={showCreatePassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showCreatePassword}
                    onClick={() => setShowCreatePassword((prev) => !prev)}
                  >
                    {showCreatePassword ? <EyeOff /> : <Eye />}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {createForm.formState.errors.password && (
                <p className="text-xs text-destructive">
                  {createForm.formState.errors.password.message}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="create-user-role">Role</Label>
              <Controller
                control={createForm.control}
                name="role"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="create-user-role">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="kiosk">Kiosk</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            {createRole === 'kiosk' ? (
              <Controller
                control={createForm.control}
                name="regionIds"
                render={({ field }) => (
                  <RegionMultiSelect
                    idPrefix="create-user"
                    regions={regions}
                    selectedIds={field.value ?? []}
                    onChange={field.onChange}
                    error={createForm.formState.errors.regionIds?.message}
                  />
                )}
              />
            ) : (
              <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                Administrators automatically have access to all regions.
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createForm.formState.isSubmitting}>
                {createForm.formState.isSubmitting ? 'Creating...' : 'Create User'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
