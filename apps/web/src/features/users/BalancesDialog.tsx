'use client';

import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { companyYear } from '@/lib/time';
import { History } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { BalanceView, UserView } from '@/lib/types';
import { cn, formatNumber } from '@/lib/utils';

/** Admin: balances per leave type and year, with the history of past adjustments. Read-only. */
export function BalancesDialog({ user, onClose }: { user: UserView | null; onClose: () => void }) {
  const thisYear = companyYear();
  const [year, setYear] = useState(thisYear);
  const balances = useQuery({
    queryKey: [...qk.users, user?.id, 'balances', year],
    queryFn: async () =>
      (
        await api.get<{ year: number; balances: BalanceView[] }>(
          `/users/${user?.id}/balances?year=${year}`,
        )
      ).data,
    enabled: user !== null,
  });

  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && onClose()}>
      {user && (
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Balances: {user.name}</DialogTitle>
            <DialogDescription>
              {user.empCode}
              {user.department ? ` · ${user.department}` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Label htmlFor="bal-year">Year</Label>
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger id="bal-year" className="h-11 w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {balances.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : balances.isError ? (
            <p className="text-sm text-destructive">{errorMessage(balances.error)}</p>
          ) : balances.data.balances.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No balances: only accounts whose role applies for leave have balances.
            </p>
          ) : (
            <ul className="space-y-3">
              {balances.data.balances.map((b) => (
                <BalanceRow key={b.id} balance={b} />
              ))}
            </ul>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

function BalanceRow({ balance: b }: { balance: BalanceView }) {
  const [showHistory, setShowHistory] = useState(false);

  return (
    <li className="rounded-md border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-ink">
          {b.leaveType}
          {!b.leaveTypeActive && (
            <span className="ml-1 text-xs font-normal text-muted-foreground">(inactive type)</span>
          )}
        </p>
        <p
          className={cn(
            'text-lg font-semibold tabular',
            b.remaining < 0 ? 'text-primary' : 'text-ink',
          )}
        >
          {formatNumber(b.remaining)}{' '}
          <span className="text-xs font-normal text-muted-foreground">remaining</span>
        </p>
      </div>
      <dl className="mt-1 grid grid-cols-4 gap-2 text-xs">
        {(
          [
            ['Allocated', b.allocated],
            ['Carried', b.carriedForward],
            ['Used', b.used],
            ['Pending', b.pending],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium text-ink tabular">{formatNumber(value)}</dd>
          </div>
        ))}
      </dl>

      {b.adjustments.length > 0 && (
        <div className="mt-2">
          <Button
            variant="link"
            className="h-11 px-0"
            onClick={() => setShowHistory((s) => !s)}
            aria-expanded={showHistory}
          >
            <History /> {showHistory ? 'Hide' : 'Show'} history ({b.adjustments.length})
          </Button>
          {showHistory && (
            <ul className="mt-1 space-y-1 text-xs">
              {b.adjustments.map((a) => (
                <li key={a.id} className="rounded-md bg-muted px-2 py-1.5">
                  <span
                    className={cn(
                      'font-semibold tabular',
                      a.delta < 0 ? 'text-primary' : 'text-approved-text',
                    )}
                  >
                    {a.delta > 0 ? '+' : ''}
                    {formatNumber(a.delta)}
                  </span>{' '}
                  {a.reason}{' '}
                  <span className="text-muted-foreground">
                    · {a.changedBy}, {format(parseISO(a.createdAt), 'd MMM yyyy')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
