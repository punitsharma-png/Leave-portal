'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { AlertTriangle, CheckCircle2, Eye, Loader2, Play } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queries';
import { formatNumber } from '@/lib/utils';

export interface RolloverMarker {
  at: string;
  byName: string;
  trigger: 'manual' | 'cron';
  employees: number;
  carried: number;
  lapsed: number;
}

export interface RolloverPreview {
  fromYear: number;
  toYear: number;
  targetLeaveType: string;
  minDays: number;
  maxDays: number;
  carryTypes: string[];
  rows: {
    userId: string;
    empCode: string;
    name: string;
    department: string | null;
    unusedByType: { leaveType: string; unused: number }[];
    unused: number;
    carried: number;
    lapsed: number;
  }[];
  totals: { employees: number; unused: number; carried: number; lapsed: number };
  done: RolloverMarker | null;
  warnings: string[];
}

const ROLLOVER_KEY = ['rollover'] as const;

/** Year-end carry forward: status, a dry-run preview, then a confirmed run (once per year). */
export function RolloverCard() {
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<RolloverPreview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const status = useQuery({
    queryKey: [...ROLLOVER_KEY, 'status'],
    queryFn: async () =>
      (
        await api.get<{ fromYear: number; toYear: number; done: RolloverMarker | null }>(
          '/rollover/status',
        )
      ).data,
  });
  const dryRun = useMutation({
    mutationFn: async () => (await api.post<RolloverPreview>('/rollover/preview', {})).data,
    onSuccess: setPreview,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const run = useMutation({
    mutationFn: async (fromYear: number) =>
      (await api.post<RolloverPreview>('/rollover/run', { fromYear })).data,
    onSuccess: (r) => {
      toast.success(
        `Rollover done: ${formatNumber(r.totals.carried)} day(s) carried into ${r.toYear}`,
      );
      setPreview(r);
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ROLLOVER_KEY });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      void queryClient.invalidateQueries({ queryKey: qk.users });
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ROLLOVER_KEY });
    },
  });

  if (status.isPending) return <Skeleton className="h-24 w-full" />;
  if (status.isError || !status.data)
    return <p className="text-sm text-destructive">{errorMessage(status.error)}</p>;
  const { fromYear, toYear, done } = status.data;

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-ink">
            Year-end rollover {fromYear} → {toYear}
          </p>
          {done ? (
            <p className="flex items-center gap-1 text-sm text-approved-text">
              <CheckCircle2 className="size-4" aria-hidden /> Done on{' '}
              {format(parseISO(done.at), 'd MMM yyyy')} by {done.byName}
              {done.trigger === 'cron' ? ' (scheduled)' : ''}: {formatNumber(done.carried)} day(s)
              for {done.employees} employee(s)
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Not run yet. Preview it first; it can only run once.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-11"
            disabled={dryRun.isPending}
            onClick={() => dryRun.mutate()}
          >
            {dryRun.isPending ? <Loader2 className="animate-spin" /> : <Eye />} Preview (dry run)
          </Button>
          <Button
            className="h-11"
            disabled={done !== null || preview === null || run.isPending}
            onClick={() => setConfirming(true)}
          >
            <Play /> Run rollover
          </Button>
        </div>
      </div>

      {preview && <PreviewTable preview={preview} />}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        {preview && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Run the {preview.fromYear} rollover?</DialogTitle>
              <DialogDescription>
                {formatNumber(preview.totals.carried)} day(s) will be credited to{' '}
                {preview.targetLeaveType} {preview.toYear} for {preview.totals.employees}{' '}
                employee(s); {formatNumber(preview.totals.lapsed)} day(s) above the cap lapse. This
                runs once and is recorded in the audit log.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" className="h-11" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                className="h-11"
                disabled={run.isPending}
                onClick={() => run.mutate(preview.fromYear)}
              >
                {run.isPending && <Loader2 className="animate-spin" aria-hidden />}
                Run rollover
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function PreviewTable({ preview: p }: { preview: RolloverPreview }) {
  return (
    <div className="space-y-2">
      {p.done && (
        <Alert>
          <CheckCircle2 aria-hidden />
          <AlertDescription>
            Already done for {p.fromYear}. The table shows what the rules give now; nothing will
            change.
          </AlertDescription>
        </Alert>
      )}
      {p.warnings.map((w) => (
        <Alert key={w} className="border-pending/50 bg-pending-tint text-pending-text">
          <AlertTriangle aria-hidden />
          <AlertTitle>Check before running</AlertTitle>
          <AlertDescription className="text-pending-text">{w}</AlertDescription>
        </Alert>
      ))}
      <p className="text-sm text-muted-foreground">
        Unused {p.carryTypes.join(' + ')} days, clamped to {formatNumber(p.minDays)}–
        {formatNumber(p.maxDays)}, go to {p.targetLeaveType} {p.toYear}.
      </p>
      <div className="max-h-80 overflow-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Employee</TableHead>
              <TableHead className="text-right">Unused</TableHead>
              <TableHead className="text-right">Carried</TableHead>
              <TableHead className="text-right">Lapses</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {p.rows.map((r) => (
              <TableRow key={r.userId}>
                <TableCell>
                  <span className="font-medium text-ink">{r.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {r.unusedByType
                      .map((u) => `${u.leaveType} ${formatNumber(u.unused)}`)
                      .join(' · ')}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular">{formatNumber(r.unused)}</TableCell>
                <TableCell className="text-right font-medium tabular">
                  {formatNumber(r.carried)}
                </TableCell>
                <TableCell className="text-right tabular">{formatNumber(r.lapsed)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>{p.totals.employees} employees</TableCell>
              <TableCell className="text-right tabular">{formatNumber(p.totals.unused)}</TableCell>
              <TableCell className="text-right tabular">{formatNumber(p.totals.carried)}</TableCell>
              <TableCell className="text-right tabular">{formatNumber(p.totals.lapsed)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </div>
  );
}
