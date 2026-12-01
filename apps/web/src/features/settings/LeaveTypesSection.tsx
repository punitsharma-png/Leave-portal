'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/field';
import { Tag } from '@/components/status';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { api, errorMessage } from '@/lib/api';
import { qk, useLeaveTypes } from '@/lib/queries';
import type { LeaveType } from '@/lib/types';
import { formatNumber } from '@/lib/utils';

/**
 * Leave types are data: add, rename, change the quota, activate / deactivate (never delete).
 * "Has a balance" is fixed when a type is created (Unpaid has none and never touches balances).
 */
export function LeaveTypesSection({ carryTarget }: { carryTarget: string }) {
  const types = useLeaveTypes(true);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<LeaveType | 'new' | null>(null);

  const toggle = useMutation({
    mutationFn: async (t: LeaveType) =>
      (await api.patch<LeaveType>(`/leave-types/${t.id}`, { isActive: !t.isActive })).data,
    onSuccess: (t) => {
      toast.success(`${t.name} ${t.isActive ? 'activated' : 'deactivated'}`);
      void queryClient.invalidateQueries({ queryKey: ['leave-types'] });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Leave types</CardTitle>
        <CardDescription>
          Deactivated types stay in history but cannot be requested.
        </CardDescription>
        <CardAction>
          <Button className="h-11" onClick={() => setEditing('new')}>
            <Plus /> Add type
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {types.isPending ? (
          <Skeleton className="h-32" />
        ) : (
          <ul className="divide-y">
            {(types.data ?? []).map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                    {t.name}
                    {!t.isActive && (
                      <Tag className="border-gray-300 bg-gray-100 text-gray-700">Inactive</Tag>
                    )}
                    {!t.isPaid && (
                      <Tag className="border-gray-300 bg-gray-50 text-gray-700">Unpaid</Tag>
                    )}
                    {t.carryForward && (
                      <Tag className="border-approved/40 bg-approved-tint text-approved-text">
                        Carries forward
                      </Tag>
                    )}
                    {t.name === carryTarget && (
                      <Tag className="border-wfh/30 bg-wfh-tint text-wfh-text">
                        Receives carried days
                      </Tag>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t.hasBalance
                      ? `${formatNumber(t.defaultDays)} days per year`
                      : 'No quota and no balance (days taken are tracked)'}
                  </p>
                </div>
                <label className="flex min-h-11 items-center gap-2 text-sm text-body">
                  Active
                  <Switch
                    checked={t.isActive}
                    onCheckedChange={() => toggle.mutate(t)}
                    aria-label={`${t.name} active`}
                  />
                </label>
                <Button
                  variant="ghost"
                  className="h-11"
                  onClick={() => setEditing(t)}
                  aria-label={`Edit ${t.name}`}
                >
                  <Pencil /> Edit
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <LeaveTypeDialog
        key={editing === 'new' ? 'new' : (editing?.id ?? 'none')}
        type={editing}
        onClose={() => setEditing(null)}
      />
    </Card>
  );
}

function LeaveTypeDialog({
  type,
  onClose,
}: {
  type: LeaveType | 'new' | null;
  onClose: () => void;
}) {
  const existing = type && type !== 'new' ? type : null;
  const queryClient = useQueryClient();
  const [name, setName] = useState(existing?.name ?? '');
  const [hasBalance, setHasBalance] = useState(existing?.hasBalance ?? true);
  const [isPaid, setIsPaid] = useState(existing?.isPaid ?? true);
  const [carry, setCarry] = useState(existing?.carryForward ?? false);
  const [quota, setQuota] = useState(existing ? String(existing.defaultDays) : '');
  const [apply, setApply] = useState(false);
  const [touched, setTouched] = useState(false);
  const n = hasBalance ? Number(quota) : 0;
  const errors = {
    name: /^[A-Za-z][A-Za-z0-9 &()'-]{1,39}$/.test(name.trim())
      ? undefined
      : 'Use 2-40 characters starting with a letter',
    quota:
      !hasBalance ||
      (quota !== '' && Number.isFinite(n) && n >= 0 && n <= 365 && Number.isInteger(n * 2))
        ? undefined
        : 'Use 0-365 days in steps of 0.5',
  };

  const save = useMutation({
    mutationFn: async () =>
      existing
        ? (
            await api.patch<LeaveType>(`/leave-types/${existing.id}`, {
              name: name.trim(),
              isPaid,
              ...(existing.hasBalance
                ? { defaultDays: n, carryForward: carry, applyToCurrentYear: apply }
                : {}),
            })
          ).data
        : (
            await api.post<LeaveType>('/leave-types', {
              name: name.trim(),
              defaultDays: n,
              hasBalance,
              isPaid,
              carryForward: hasBalance && carry,
            })
          ).data,
    onSuccess: (t) => {
      toast.success(
        existing
          ? `${t.name} updated`
          : t.hasBalance
            ? `${t.name} added; this year's balances were created`
            : `${t.name} added`,
      );
      void queryClient.invalidateQueries({ queryKey: ['leave-types'] });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open={type !== null} onOpenChange={(o) => !o && onClose()}>
      {type !== null && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{existing ? `Edit ${existing.name}` : 'Add leave type'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Field id="lt-name" label="Name" error={touched ? errors.name : undefined} required>
              <Input
                id="lt-name"
                className="h-11"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <SwitchLine
              id="lt-balance"
              label="Has a yearly balance"
              hint={
                existing
                  ? 'Fixed when the type was created.'
                  : 'Off for a type like Unpaid: no quota, only days taken are tracked.'
              }
              checked={hasBalance}
              disabled={existing !== null}
              onChange={setHasBalance}
            />
            <SwitchLine
              id="lt-paid"
              label="Paid leave"
              hint="Counted in the employee's paid-leave total."
              checked={isPaid}
              onChange={setIsPaid}
            />
            {hasBalance && (
              <>
                <Field
                  id="lt-quota"
                  label="Days per year"
                  error={touched ? errors.quota : undefined}
                  required
                >
                  <Input
                    id="lt-quota"
                    inputMode="decimal"
                    className="h-11 max-w-32"
                    value={quota}
                    onChange={(e) => setQuota(e.target.value)}
                  />
                </Field>
                <SwitchLine
                  id="lt-carry"
                  label="Unused days carry forward"
                  hint="Counted at the year-end rollover (capped by the carry-forward settings)."
                  checked={carry}
                  onChange={setCarry}
                />
              </>
            )}
            {existing?.hasBalance && n !== existing.defaultDays && (
              <label className="flex cursor-pointer items-start gap-3">
                <Checkbox
                  checked={apply}
                  onCheckedChange={(v) => setApply(v === true)}
                  className="mt-0.5"
                />
                <span className="text-sm">
                  <span className="font-medium text-ink">Also apply to this year</span>
                  <span className="block text-muted-foreground">
                    Sets every employee&apos;s allocation for this year to the new quota.
                  </span>
                </span>
              </label>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button
              className="h-11"
              disabled={save.isPending}
              onClick={() => {
                setTouched(true);
                if (!errors.name && !errors.quota) save.mutate();
              }}
            >
              {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

export function SwitchLine({
  id,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        className="mt-1"
      />
    </div>
  );
}
