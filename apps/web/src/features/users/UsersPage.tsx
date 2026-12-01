'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Link2, Loader2, Pencil, Plus, Power, Scale, Search, Users } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { RoleBadge } from '@/components/layout/AppShell';
import { describedBy, Field } from '@/components/field';
import { EmptyState, PageHeader } from '@/components/page';
import { Tag } from '@/components/status';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { UserView } from '@/lib/types';
import { useUrlFilters } from '@/lib/url';
import { cn } from '@/lib/utils';
import { BalancesDialog } from './BalancesDialog';
import { PASSWORD_HINT, passwordError, UserFormDialog } from './UserFormDialog';

const NONE = '__none__';

export function UsersPage() {
  const { can, user: me } = useAuth();
  const canBalances = can('balances.manage');
  const { values, set } = useUrlFilters(['q', 'status'] as const);
  const status = ['active', 'inactive'].includes(values.status) ? values.status : 'all';
  const [form, setForm] = useState<UserView | 'new' | null>(null);
  const [resetting, setResetting] = useState<UserView | null>(null);
  const [toggling, setToggling] = useState<UserView | null>(null);
  const [linking, setLinking] = useState<UserView | null>(null);
  const [balancesFor, setBalancesFor] = useState<UserView | null>(null);

  const params = new URLSearchParams({ status });
  if (values.q.trim()) params.set('q', values.q.trim());
  const users = useQuery({
    queryKey: [...qk.users, params.toString()],
    queryFn: async () => (await api.get<UserView[]>(`/users?${params.toString()}`)).data,
    placeholderData: (previous) => previous,
  });

  const actions = (u: UserView) => (
    <RowActions
      user={u}
      isMe={u.id === me?.id}
      canBalances={canBalances}
      onEdit={() => setForm(u)}
      onReset={() => setResetting(u)}
      onToggle={() => setToggling(u)}
      onLink={() => setLinking(u)}
      onBalances={() => setBalancesFor(u)}
    />
  );

  return (
    <>
      <PageHeader
        title="Users"
        description="Employees, staff accounts, roles, linked accounts and leave balances."
        actions={
          <Button className="h-11" onClick={() => setForm('new')}>
            <Plus /> Add employee
          </Button>
        }
      />

      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_180px]">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={values.q}
            onChange={(e) => set({ q: e.target.value })}
            placeholder="Search name, ID, email or department"
            aria-label="Search users"
            className="h-11 pl-9"
          />
        </div>
        <Select value={status} onValueChange={(v) => set({ status: v === 'all' ? null : v })}>
          <SelectTrigger className="h-11 w-full" aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All users</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Deactivated</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {users.isPending ? (
        <Card>
          <CardContent className="space-y-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : users.isError ? (
        <Card>
          <EmptyState
            icon={Users}
            title="Could not load users"
            description={errorMessage(users.error)}
          />
        </Card>
      ) : users.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title="No users found"
            description={values.q ? 'Try a different search.' : undefined}
          />
        </Card>
      ) : (
        <>
          <Card className="hidden py-0 md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">Account</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Linked account</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="px-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.data.map((u) => (
                  <TableRow
                    key={u.id}
                    className={cn(!u.isActive && 'bg-muted/50 text-muted-foreground')}
                  >
                    <TableCell className="px-4">
                      <p className="font-medium text-ink">{u.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {u.empCode} · {u.email}
                      </p>
                    </TableCell>
                    <TableCell>
                      {u.department ?? '-'}
                      {u.designation && (
                        <span className="block text-xs text-muted-foreground">{u.designation}</span>
                      )}
                      {u.manager && (
                        <span className="block text-xs text-muted-foreground">
                          Manager: {u.manager.name}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <RoleBadge role={u.role.name} />
                        {!u.isTracked && (
                          <span className="text-xs text-muted-foreground">Staff account</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <LinkInfo user={u} />
                    </TableCell>
                    <TableCell>
                      <ActiveBadge active={u.isActive} />
                    </TableCell>
                    <TableCell className="px-4">{actions(u)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <ul className="space-y-3 md:hidden">
            {users.data.map((u) => (
              <li key={u.id}>
                <Card className={cn('gap-3 py-4', !u.isActive && 'bg-muted/50')}>
                  <CardContent className="space-y-3 px-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{u.name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {u.empCode} · {u.email}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {u.department ?? 'No department'}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <RoleBadge role={u.role.name} />
                        <ActiveBadge active={u.isActive} />
                      </div>
                    </div>
                    <LinkInfo user={u} />
                    {actions(u)}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}

      <UserFormDialog
        key={form === 'new' ? 'new' : (form?.id ?? 'none')}
        user={form}
        managers={users.data ?? []}
        onClose={() => setForm(null)}
      />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
      <StatusDialog user={toggling} onClose={() => setToggling(null)} />
      <LinkedAccountDialog
        key={linking?.id ?? 'none'}
        user={linking}
        onClose={() => setLinking(null)}
      />
      <BalancesDialog user={balancesFor} onClose={() => setBalancesFor(null)} />
    </>
  );
}

function LinkInfo({ user: u }: { user: UserView }) {
  if (u.linkedAccount) {
    return (
      <span className="flex items-center gap-1 text-xs text-body">
        <Link2 className="size-3.5" aria-hidden /> Own leave via {u.linkedAccount.email}
      </span>
    );
  }
  if (u.linkedFrom) {
    return (
      <span className="flex items-center gap-1 text-xs text-body">
        <Link2 className="size-3.5" aria-hidden /> Employee account of {u.linkedFrom.email}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">—</span>;
}

function ActiveBadge({ active }: { active: boolean }) {
  return active ? (
    <Tag className="border-approved/40 bg-approved-tint text-approved-text">Active</Tag>
  ) : (
    <Tag className="border-gray-300 bg-gray-100 text-gray-700">Deactivated</Tag>
  );
}

function RowActions({
  user,
  isMe,
  canBalances,
  onEdit,
  onReset,
  onToggle,
  onLink,
  onBalances,
}: {
  user: UserView;
  isMe: boolean;
  canBalances: boolean;
  onEdit: () => void;
  onReset: () => void;
  onToggle: () => void;
  onLink: () => void;
  onBalances: () => void;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {canBalances && user.isTracked && (
        <Button
          variant="outline"
          className="h-11"
          onClick={onBalances}
          aria-label={`Balances of ${user.name}`}
        >
          <Scale /> Balances
        </Button>
      )}
      {!user.isTracked && (
        <Button
          variant="outline"
          className="h-11"
          onClick={onLink}
          aria-label={`Linked account of ${user.name}`}
        >
          <Link2 /> <span className="md:sr-only">Linked account</span>
        </Button>
      )}
      <Button variant="ghost" className="h-11" onClick={onEdit} aria-label={`Edit ${user.name}`}>
        <Pencil />
        <span className="md:sr-only">Edit</span>
      </Button>
      <Button
        variant="ghost"
        className="h-11"
        onClick={onReset}
        aria-label={`Reset password of ${user.name}`}
      >
        <KeyRound />
        <span className="md:sr-only">Password</span>
      </Button>
      {!isMe && (
        <Button
          variant="ghost"
          className="h-11"
          onClick={onToggle}
          aria-label={`${user.isActive ? 'Deactivate' : 'Activate'} ${user.name}`}
        >
          <Power className={user.isActive ? 'text-primary' : 'text-approved'} />
          <span className="md:sr-only">{user.isActive ? 'Deactivate' : 'Activate'}</span>
        </Button>
      )}
    </div>
  );
}

/** Staff (HR / Admin) account -> the same person's employee account, used for their own leave. */
function LinkedAccountDialog({ user, onClose }: { user: UserView | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [choice, setChoice] = useState<string>(user?.linkedAccount?.id ?? NONE);
  const candidates = useQuery({
    queryKey: [...qk.users, 'link-candidates'],
    queryFn: async () => (await api.get<UserView[]>('/users?status=active')).data,
    enabled: user !== null,
  });
  // Employee accounts that are free (or already linked to this account).
  const options = (candidates.data ?? []).filter(
    (u) => u.isTracked && !u.linkedAccount && (!u.linkedFrom || u.linkedFrom.id === user?.id),
  );
  const save = useMutation({
    mutationFn: async (u: UserView) =>
      (
        await api.patch<UserView>(`/users/${u.id}/linked-account`, {
          linkedUserId: choice === NONE ? null : choice,
        })
      ).data,
    onSuccess: (u) => {
      toast.success(
        u.linkedAccount ? `Linked to ${u.linkedAccount.email}` : 'Linked account removed',
      );
      void queryClient.invalidateQueries({ queryKey: qk.users });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && onClose()}>
      {user && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Linked account for {user.name}</DialogTitle>
            <DialogDescription>
              {user.email} is a staff account. Link the same person&apos;s employee account: they
              use it to apply for leave and WFH, it is counted once in headcount, and its requests
              are decided by Admin when the staff account is HR or Admin.
            </DialogDescription>
          </DialogHeader>
          <Field
            id="linked-account"
            label="Employee account"
            hint="Only active employee accounts that are not linked yet are listed."
          >
            <Select value={choice} onValueChange={setChoice}>
              <SelectTrigger
                id="linked-account"
                className="h-11 w-full"
                aria-describedby="linked-account-hint"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>No linked account</SelectItem>
                {options.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.name} ({o.email})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button className="h-11" disabled={save.isPending} onClick={() => save.mutate(user)}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: UserView | null; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const error = passwordError(password);
  const close = () => {
    setPassword('');
    setTouched(false);
    onClose();
  };
  const reset = useMutation({
    mutationFn: async (u: UserView) => api.post(`/users/${u.id}/reset-password`, { password }),
    onSuccess: () => {
      toast.success('Password reset. Share the new temporary password securely.');
      close();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const shownError = touched ? error : undefined;
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && close()}>
      {user && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password for {user.name}</DialogTitle>
          </DialogHeader>
          <Field
            id="newPassword"
            label="New temporary password"
            error={shownError}
            hint={PASSWORD_HINT}
            required
          >
            <Input
              id="newPassword"
              type="text"
              autoComplete="new-password"
              className="h-11"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={shownError ? true : undefined}
              aria-describedby={describedBy('newPassword', shownError, PASSWORD_HINT)}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={close}>
              Cancel
            </Button>
            <Button
              className="h-11"
              disabled={reset.isPending}
              onClick={() => {
                setTouched(true);
                if (!error) reset.mutate(user);
              }}
            >
              {reset.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Reset password
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

function StatusDialog({ user, onClose }: { user: UserView | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async (u: UserView) =>
      (await api.patch<UserView>(`/users/${u.id}/status`, { isActive: !u.isActive })).data,
    onSuccess: (u) => {
      toast.success(u.isActive ? `${u.name} activated` : `${u.name} deactivated`);
      void queryClient.invalidateQueries({ queryKey: qk.users });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && onClose()}>
      {user && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {user.isActive ? `Deactivate ${user.name}?` : `Activate ${user.name}?`}
            </DialogTitle>
            <DialogDescription>
              {user.isActive
                ? 'They will not be able to sign in and are hidden from presence. Their history is kept.'
                : 'They will be able to sign in again.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button
              className="h-11"
              disabled={toggle.isPending}
              onClick={() => toggle.mutate(user)}
            >
              {toggle.isPending && <Loader2 className="animate-spin" aria-hidden />}
              {user.isActive ? 'Deactivate' : 'Activate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
