'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Info,
  Loader2,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UserCog,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { Field } from '@/components/field';
import { EmptyState, PageHeader } from '@/components/page';
import { Tag } from '@/components/status';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { Permission, RoleView, UserView } from '@/lib/types';

interface PermissionInfo {
  key: Permission;
  description: string;
}

/** HR and ADMIN people apply from a linked employee account, so these roles never get leave.apply. */
export const STAFF_ROLES = ['HR', 'ADMIN'];

export function RolesPage() {
  const [editing, setEditing] = useState<RoleView | 'new' | null>(null);
  const [deleting, setDeleting] = useState<RoleView | null>(null);
  const queryClient = useQueryClient();
  const roles = useQuery({
    queryKey: qk.roles,
    queryFn: async () => (await api.get<RoleView[]>('/roles')).data,
  });
  const permissions = useQuery({
    queryKey: ['permissions'],
    queryFn: async () => (await api.get<PermissionInfo[]>('/permissions')).data,
    staleTime: Infinity,
  });

  const remove = useMutation({
    mutationFn: async (r: RoleView) => api.delete(`/roles/${r.id}`),
    onSuccess: () => {
      toast.success('Role deleted');
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: qk.roles });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="Roles decide what each person can see and do. System roles are read-only."
        actions={
          <Button className="h-11" onClick={() => setEditing('new')}>
            <Plus /> New role
          </Button>
        }
      />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Roles</CardTitle>
          </CardHeader>
          <CardContent>
            {roles.isPending ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }, (_, i) => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            ) : roles.isError ? (
              <EmptyState icon={ShieldCheck} title="Could not load roles" />
            ) : (
              <ul className="divide-y">
                {roles.data.map((r) => (
                  <li
                    key={r.id}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-semibold text-ink">
                        {r.name}
                        {r.isSystem && (
                          <Tag icon={Lock} className="border-border bg-muted text-body">
                            System
                          </Tag>
                        )}
                      </p>
                      {r.description && (
                        <p className="text-sm text-muted-foreground">{r.description}</p>
                      )}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {r.userCount} user{r.userCount === 1 ? '' : 's'} · {r.permissions.length}{' '}
                        permission
                        {r.permissions.length === 1 ? '' : 's'}
                      </p>
                      {r.isSystem && STAFF_ROLES.includes(r.name) && (
                        <p className="mt-1 flex items-center gap-1 text-xs text-body">
                          <Info className="size-3.5" aria-hidden /> Never applies for leave: these
                          people use a linked employee account.
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {r.permissions.map((p) => (
                          <Badge
                            key={p}
                            variant="outline"
                            className="font-mono text-[11px] text-body"
                          >
                            {p}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    {!r.isSystem && (
                      <div className="flex shrink-0 gap-1">
                        <Button
                          variant="ghost"
                          className="h-11"
                          onClick={() => setEditing(r)}
                          aria-label={`Edit ${r.name}`}
                        >
                          <Pencil /> Edit
                        </Button>
                        <Button
                          variant="ghost"
                          className="h-11"
                          onClick={() => setDeleting(r)}
                          disabled={r.userCount > 0}
                          title={r.userCount > 0 ? 'Reassign its users before deleting' : undefined}
                          aria-label={`Delete ${r.name}`}
                        >
                          <Trash2 /> Delete
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <AssignRoleCard roles={roles.data ?? []} />
      </div>

      <RoleDialog
        key={editing === 'new' ? 'new' : (editing?.id ?? 'none')}
        role={editing}
        permissions={permissions.data ?? []}
        onClose={() => setEditing(null)}
      />

      <Dialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        {deleting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete role {deleting.name}?</DialogTitle>
              <DialogDescription>This cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" className="h-11" onClick={() => setDeleting(null)}>
                Keep
              </Button>
              <Button
                className="h-11"
                disabled={remove.isPending}
                onClick={() => remove.mutate(deleting)}
              >
                {remove.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function RoleDialog({
  role,
  permissions,
  onClose,
}: {
  role: RoleView | 'new' | null;
  permissions: PermissionInfo[];
  onClose: () => void;
}) {
  const existing = role && role !== 'new' ? role : null;
  const queryClient = useQueryClient();
  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [selected, setSelected] = useState<Set<Permission>>(new Set(existing?.permissions ?? []));
  const [touched, setTouched] = useState(false);
  const nameError = /^[A-Za-z][A-Za-z0-9 _-]{1,39}$/.test(name.trim())
    ? undefined
    : 'Use 2-40 letters, numbers, spaces, - or _, starting with a letter';
  const staffName = STAFF_ROLES.includes(name.trim().toUpperCase());
  const forbidden = staffName && selected.has('leave.apply');

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: name.trim(),
        description: description.trim() || undefined,
        permissions: [...selected],
      };
      return existing
        ? (await api.patch<RoleView>(`/roles/${existing.id}`, body)).data
        : (await api.post<RoleView>('/roles', body)).data;
    },
    onSuccess: (r) => {
      toast.success(existing ? `${r.name} updated` : `${r.name} created`);
      void queryClient.invalidateQueries({ queryKey: qk.roles });
      void queryClient.invalidateQueries({ queryKey: qk.settings });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const toggle = (p: Permission, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(p);
      else next.delete(p);
      return next;
    });

  return (
    <Dialog open={role !== null} onOpenChange={(o) => !o && onClose()}>
      {role !== null && (
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{existing ? `Edit ${existing.name}` : 'New role'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Field id="role-name" label="Name" error={touched ? nameError : undefined} required>
              <Input
                id="role-name"
                className="h-11"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. TEAM_LEAD"
              />
            </Field>
            <Field id="role-desc" label="Description" hint="Optional">
              <Textarea
                id="role-desc"
                rows={2}
                maxLength={200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-ink">Permissions</legend>
              <ul className="space-y-1">
                {permissions.map((p) => (
                  <li key={p.key}>
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md px-2 py-2 hover:bg-muted">
                      <Checkbox
                        checked={selected.has(p.key)}
                        onCheckedChange={(v) => toggle(p.key, v === true)}
                        className="mt-0.5"
                        aria-describedby={`perm-${p.key}`}
                      />
                      <span>
                        <span className="block font-mono text-xs text-ink">{p.key}</span>
                        <span id={`perm-${p.key}`} className="text-sm text-muted-foreground">
                          {p.description}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
            {forbidden && (
              <Alert variant="destructive">
                <AlertTriangle aria-hidden />
                <AlertDescription>HR and ADMIN can never be granted leave.apply.</AlertDescription>
              </Alert>
            )}
            {existing && existing.name !== name.trim() && (
              <Alert>
                <Info aria-hidden />
                <AlertDescription>
                  Renaming also updates the approval routing that mentions this role.
                </AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button
              className="h-11"
              disabled={save.isPending || forbidden}
              onClick={() => {
                setTouched(true);
                if (!nameError) save.mutate();
              }}
            >
              {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Save role
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

function AssignRoleCard({ roles }: { roles: RoleView[] }) {
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const [userId, setUserId] = useState('');
  const [roleId, setRoleId] = useState('');
  const users = useQuery({
    queryKey: [...qk.users, 'status=active'],
    queryFn: async () => (await api.get<UserView[]>('/users?status=active')).data,
  });
  const target = users.data?.find((u) => u.id === userId);
  const removingOwnAdmin =
    target?.id === me?.id &&
    target?.role.name === 'ADMIN' &&
    roleId !== '' &&
    Number(roleId) !== target.role.id;

  const assign = useMutation({
    mutationFn: async () =>
      (await api.patch<UserView>(`/users/${userId}/role`, { roleId: Number(roleId) })).data,
    onSuccess: (u) => {
      toast.success(`${u.name} is now ${u.role.name}`);
      void queryClient.invalidateQueries({ queryKey: qk.users });
      void queryClient.invalidateQueries({ queryKey: qk.roles });
      setUserId('');
      setRoleId('');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="text-base">Assign role</CardTitle>
        <CardDescription>Each user has exactly one role. Changes are audit-logged.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (userId && roleId && !removingOwnAdmin) assign.mutate();
          }}
        >
          <Field id="assign-user" label="User">
            <Select
              value={userId}
              onValueChange={(v) => {
                setUserId(v);
                setRoleId(String(users.data?.find((u) => u.id === v)?.role.id ?? ''));
              }}
            >
              <SelectTrigger id="assign-user" className="h-11 w-full" aria-label="User">
                <SelectValue placeholder="Choose user" />
              </SelectTrigger>
              <SelectContent>
                {(users.data ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name} ({u.empCode}) · {u.role.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="assign-role" label="Role">
            <Select value={roleId} onValueChange={setRoleId} disabled={!userId}>
              <SelectTrigger id="assign-role" className="h-11 w-full" aria-label="Role">
                <SelectValue placeholder="Choose role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.id} value={String(r.id)}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {removingOwnAdmin && (
            <Alert className="border-pending/50 bg-pending-tint text-pending-text">
              <AlertTriangle aria-hidden />
              <AlertDescription className="text-pending-text">
                You cannot remove your own Admin role.
              </AlertDescription>
            </Alert>
          )}
          <Button
            type="submit"
            className="h-11 w-full"
            disabled={
              assign.isPending ||
              !userId ||
              !roleId ||
              removingOwnAdmin ||
              Number(roleId) === target?.role.id
            }
          >
            {assign.isPending ? <Loader2 className="animate-spin" /> : <UserCog />} Save role
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
