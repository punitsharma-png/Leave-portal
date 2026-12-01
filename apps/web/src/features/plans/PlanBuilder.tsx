'use client';

import { AlertTriangle, CalendarRange, Clock, Loader2, Send, XCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { DateRangePicker } from '@/features/apply/DateRangePicker';
import { errorDetails, errorMessage } from '@/lib/api';
import { toDate } from '@/lib/dates';
import { useLeaveTypes, useSettings } from '@/lib/queries';
import type { LeaveType, PlanAction, PlanDayRow, PlanPreview } from '@/lib/types';
import { cn, days, formatNumber } from '@/lib/utils';
import { format } from 'date-fns';
import { type PlanDayChoice, type PlanDraft, toDraft, usePlanPreview, useSubmitPlan } from './api';
import { fmtDateTime, monthName, segmentChip, totalsLine } from './format';

const ACTIONS: { value: PlanAction; label: string }[] = [
  { value: 'OFFICE', label: 'Office' },
  { value: 'LEAVE', label: 'Leave' },
  { value: 'WFH', label: 'WFH' },
];
const FULL_DAY = 'FULL';

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/**
 * Planned leave: pick a range, choose Office / Leave / WFH per working day, see the live
 * summary (segments, totals, balance after, WFH limit, conflicts, auto-approval time), submit once.
 */
export function PlanBuilder() {
  const settings = useSettings();
  const leaveTypes = useLeaveTypes();
  const active = useMemo(
    () => (leaveTypes.data ?? []).filter((t) => t.isActive),
    [leaveTypes.data],
  );
  const defaultLeave = active.find((t) => t.name === 'Casual') ?? active[0];
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [choices, setChoices] = useState<Record<string, PlanDayChoice>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const submit = useSubmitPlan();

  const draft = useMemo<PlanDraft | null>(
    () => (start && end ? toDraft(start, end, choices) : null),
    [start, end, choices],
  );
  const debounced = useDebounced(draft, 300);
  const preview = usePlanPreview(debounced);
  const rows = start ? (preview.data?.days ?? []) : [];
  const working = rows.filter((r) => r.status === 'WORKING');
  const halfDay = settings.data?.allowHalfDay ?? { leave: false, wfh: false };
  const stale = draft !== debounced || preview.isFetching;

  const setDay = (date: string, choice: PlanDayChoice) =>
    setChoices((c) => ({ ...c, [date]: choice }));
  const setMany = (dates: Iterable<string>, choice: PlanDayChoice) =>
    setChoices((c) => {
      const next = { ...c };
      for (const d of dates) next[d] = choice;
      return next;
    });

  const reset = () => {
    setStart('');
    setEnd('');
    setChoices({});
    setSelected(new Set());
    setReason('');
  };

  const onSubmit = () => {
    if (!draft) return;
    submit.mutate(toDraft(draft.startDate, draft.endDate, choices, reason), {
      onSuccess: () => {
        toast.success('Plan submitted', { description: 'Your approvers have been notified.' });
        setSheetOpen(false);
        reset();
      },
      onError: (error) => {
        const details = errorDetails(error);
        toast.error(
          errorMessage(error),
          details.length > 1 ? { description: details.slice(1).join(' ') } : undefined,
        );
      },
    });
  };

  const canSubmit = Boolean(preview.data?.canSubmit) && !stale && !submit.isPending;
  const summary =
    preview.data && start ? (
      <PlanSummary
        preview={preview.data}
        workingDays={settings.data?.plannedLeaveAutoApproveWorkingDays ?? 2}
      />
    ) : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Plan your days</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="plan-range">Dates</Label>
            <DateRangePicker
              id="plan-range"
              start={start}
              end={end}
              single={false}
              weekendDays={settings.data?.weekendDays ?? [0, 6]}
              onChange={(s, e) => {
                setStart(s);
                setEnd(e);
                setSelected(new Set());
              }}
            />
            <p className="text-sm text-muted-foreground">
              Up to {settings.data?.plannedLeaveMaxCalendarDays ?? 31} calendar days. Weekends and
              holidays are skipped.
            </p>
          </div>

          {!start ? (
            <EmptyState
              icon={CalendarRange}
              title="Pick the dates of your plan"
              description="Then choose Office, Leave or WFH for each working day. One submission, one decision."
              className="py-6"
            />
          ) : preview.isError && !preview.data ? (
            <EmptyState
              icon={XCircle}
              title="Your plan could not be checked"
              description={errorMessage(preview.error)}
              className="py-6"
            />
          ) : preview.isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : (
            <>
              <BulkBar
                selected={selected}
                leaveTypes={active}
                onApply={(choice) => {
                  setMany(selected, choice);
                  setSelected(new Set());
                }}
                onClear={() => setSelected(new Set())}
                onAllLeave={() =>
                  defaultLeave &&
                  setMany(
                    working.map((r) => r.date),
                    { action: 'LEAVE', leaveTypeId: defaultLeave.id },
                  )
                }
                allLeaveLabel={
                  defaultLeave ? `${defaultLeave.name} leave on all working days` : null
                }
              />
              <ul className="divide-y rounded-md border" aria-label="Days in the plan">
                {rows.map((row) => (
                  <DayRow
                    key={row.date}
                    row={row}
                    choice={choices[row.date]}
                    leaveTypes={active}
                    defaultLeaveTypeId={defaultLeave?.id}
                    halfDay={halfDay}
                    selected={selected.has(row.date)}
                    onSelect={(on) =>
                      setSelected((s) => {
                        const next = new Set(s);
                        if (on) next.add(row.date);
                        else next.delete(row.date);
                        return next;
                      })
                    }
                    onChange={(c) => setDay(row.date, c)}
                  />
                ))}
              </ul>
              <div className="space-y-1.5">
                <Label htmlFor="plan-reason">Reason</Label>
                <Textarea
                  id="plan-reason"
                  rows={2}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <p className="text-sm text-muted-foreground">Optional. Only approvers see it.</p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Desktop: the summary next to the list. */}
      <div className="hidden lg:block">
        <Card className="sticky top-20">
          <CardHeader>
            <CardTitle className="text-base">Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {summary ?? <p className="text-sm text-muted-foreground">Nothing planned yet.</p>}
            <SubmitButton disabled={!canSubmit} pending={submit.isPending} onClick={onSubmit} />
          </CardContent>
        </Card>
      </div>

      {/* Phone / tablet: a sticky bar that opens the summary in a sheet. */}
      {start && preview.data && (
        <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t bg-white px-4 py-2 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] lg:hidden">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="min-h-11 min-w-0 flex-1 text-left"
              onClick={() => setSheetOpen(true)}
              aria-haspopup="dialog"
            >
              <span className="block truncate text-sm font-medium text-ink">
                {preview.data.totals.totalDays > 0
                  ? totalsLine(preview.data.totals)
                  : 'Nothing planned yet'}
              </span>
              <span className="block text-xs text-muted-foreground">
                {preview.data.issues.some((i) => i.severity === 'error')
                  ? 'Fix the problems first · tap for details'
                  : 'Tap for the summary'}
              </span>
            </button>
            <SubmitButton
              disabled={!canSubmit}
              pending={submit.isPending}
              onClick={onSubmit}
              compact
            />
          </div>
        </div>
      )}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-xl pb-8">
          <SheetHeader>
            <SheetTitle>Plan summary</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4">
            {summary}
            <SubmitButton disabled={!canSubmit} pending={submit.isPending} onClick={onSubmit} />
          </div>
        </SheetContent>
      </Sheet>
      {/* Room for the sticky bar so it never covers the last row. */}
      {start && <div className="h-20 lg:hidden" aria-hidden />}
    </div>
  );
}

function SubmitButton({
  disabled,
  pending,
  onClick,
  compact = false,
}: {
  disabled: boolean;
  pending: boolean;
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <Button className={cn('h-11', !compact && 'w-full')} disabled={disabled} onClick={onClick}>
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
      Submit plan
    </Button>
  );
}

function BulkBar({
  selected,
  leaveTypes,
  onApply,
  onClear,
  onAllLeave,
  allLeaveLabel,
}: {
  selected: Set<string>;
  leaveTypes: LeaveType[];
  onApply: (choice: PlanDayChoice) => void;
  onClear: () => void;
  onAllLeave: () => void;
  allLeaveLabel: string | null;
}) {
  const options: { value: string; label: string; choice: PlanDayChoice }[] = [
    { value: 'OFFICE', label: 'Office', choice: { action: 'OFFICE' } },
    { value: 'WFH', label: 'WFH', choice: { action: 'WFH' } },
    ...leaveTypes.map((t) => ({
      value: `LEAVE:${t.id}`,
      label: `Leave (${t.name})`,
      choice: { action: 'LEAVE' as const, leaveTypeId: t.id },
    })),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {selected.size > 0 ? (
        <>
          <Select
            value=""
            onValueChange={(v) => {
              const o = options.find((x) => x.value === v);
              if (o) onApply(o.choice);
            }}
          >
            <SelectTrigger
              className="h-11 w-auto min-w-44"
              aria-label={`Set ${selected.size} selected days to`}
            >
              <SelectValue
                placeholder={`Set ${selected.size} day${selected.size === 1 ? '' : 's'} to…`}
              />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="ghost" className="h-11" onClick={onClear}>
            Clear selection
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Tick days to change several at once.</p>
      )}
      {allLeaveLabel && (
        <Button variant="outline" className="h-11 sm:ml-auto" onClick={onAllLeave}>
          {allLeaveLabel}
        </Button>
      )}
    </div>
  );
}

function DayRow({
  row,
  choice,
  leaveTypes,
  defaultLeaveTypeId,
  halfDay,
  selected,
  onSelect,
  onChange,
}: {
  row: PlanDayRow;
  choice: PlanDayChoice | undefined;
  leaveTypes: LeaveType[];
  defaultLeaveTypeId: number | undefined;
  halfDay: { leave: boolean; wfh: boolean };
  selected: boolean;
  onSelect: (on: boolean) => void;
  onChange: (c: PlanDayChoice) => void;
}) {
  const label = format(toDate(row.date), 'EEE d MMM');
  if (row.status !== 'WORKING') {
    return (
      <li className="flex min-h-12 items-center gap-3 bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
        <span className="w-24 shrink-0 font-medium">{label}</span>
        <span>
          {row.status === 'HOLIDAY' ? `Holiday${row.holiday ? `: ${row.holiday}` : ''}` : 'Weekend'}
        </span>
      </li>
    );
  }
  const action = choice?.action ?? 'OFFICE';
  const allowHalf = action === 'LEAVE' ? halfDay.leave : action === 'WFH' ? halfDay.wfh : false;
  const checkboxId = `plan-day-${row.date}`;
  return (
    <li
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2',
        selected && 'bg-secondary/60',
      )}
    >
      <div className="flex w-32 shrink-0 items-center gap-2">
        <Checkbox
          id={checkboxId}
          checked={selected}
          onCheckedChange={(v) => onSelect(v === true)}
          aria-label={`Select ${label}`}
        />
        <label htmlFor={checkboxId} className="text-sm font-medium text-ink">
          {label}
        </label>
      </div>
      <div
        role="radiogroup"
        aria-label={`${label}: where`}
        className="inline-flex rounded-md border p-0.5"
      >
        {ACTIONS.map((a) => (
          <button
            key={a.value}
            type="button"
            role="radio"
            aria-checked={action === a.value}
            onClick={() =>
              onChange(
                a.value === 'LEAVE'
                  ? { action: 'LEAVE', leaveTypeId: choice?.leaveTypeId ?? defaultLeaveTypeId }
                  : { action: a.value },
              )
            }
            className={cn(
              'h-10 min-w-16 rounded px-3 text-sm font-medium transition-colors',
              action === a.value
                ? a.value === 'LEAVE'
                  ? 'bg-leave-tint text-leave-text'
                  : a.value === 'WFH'
                    ? 'bg-wfh-tint text-wfh-text'
                    : 'bg-muted text-ink'
                : 'text-muted-foreground hover:bg-muted',
            )}
          >
            {a.label}
          </button>
        ))}
      </div>
      {action === 'LEAVE' && (
        <Select
          value={choice?.leaveTypeId ? String(choice.leaveTypeId) : ''}
          onValueChange={(v) => onChange({ ...choice, action: 'LEAVE', leaveTypeId: Number(v) })}
        >
          <SelectTrigger className="h-11 w-32" aria-label={`${label}: leave type`}>
            <SelectValue placeholder="Leave type" />
          </SelectTrigger>
          <SelectContent>
            {leaveTypes.map((t) => (
              <SelectItem key={t.id} value={String(t.id)}>
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {allowHalf && (
        <Select
          value={choice?.halfDay ?? FULL_DAY}
          onValueChange={(v) =>
            onChange({
              action,
              ...(action === 'LEAVE'
                ? { leaveTypeId: choice?.leaveTypeId ?? defaultLeaveTypeId }
                : {}),
              ...(v === FULL_DAY ? {} : { halfDay: v as 'FIRST_HALF' | 'SECOND_HALF' }),
            })
          }
        >
          <SelectTrigger className="h-11 w-36" aria-label={`${label}: full or half day`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FULL_DAY}>Full day</SelectItem>
            <SelectItem value="FIRST_HALF">First half</SelectItem>
            <SelectItem value="SECOND_HALF">Second half</SelectItem>
          </SelectContent>
        </Select>
      )}
    </li>
  );
}

/** Segment chips, totals, balance after, WFH limit, problems and the auto-approval note. */
export function PlanSummary({
  preview,
  workingDays,
}: {
  preview: PlanPreview;
  workingDays: number;
}) {
  const errors = preview.issues.filter((i) => i.severity === 'error');
  const warnings = preview.issues.filter((i) => i.severity === 'warning' && i.code !== 'WFH_LIMIT');
  const wfhOver = preview.wfhByMonth.filter((m) => m.exceeds);
  return (
    <div className="space-y-4 text-sm">
      {preview.segments.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Segments">
          {preview.segments.map((s) => (
            <li
              key={`${s.startDate}-${s.type}`}
              className={cn(
                'rounded-full px-2.5 py-1 text-xs font-medium',
                s.type === 'WFH' ? 'bg-wfh-tint text-wfh-text' : 'bg-leave-tint text-leave-text',
              )}
            >
              {segmentChip(s)}
            </li>
          ))}
        </ul>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {preview.totals.leave.map((l) => (
          <SummaryRow key={l.leaveTypeId} label={`${l.name} leave`} value={days(l.days)} />
        ))}
        <SummaryRow label="WFH" value={days(preview.totals.wfhDays)} />
        {preview.balances.map((b) => (
          <SummaryRow
            key={`${b.leaveTypeId}-${b.year}`}
            label={`${b.name} after${preview.balances.length > 1 ? ` (${b.year})` : ''}`}
            value={`${formatNumber(b.after)} of ${formatNumber(b.remaining)} left`}
            danger={b.after < 0}
          />
        ))}
      </dl>

      {wfhOver.length > 0 && (
        <div
          role="note"
          className="flex items-start gap-2 rounded-md border border-pending/40 bg-pending-tint px-3 py-2 text-pending-text"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="space-y-1">
            {wfhOver.map((m) => (
              <p key={m.month}>
                {monthName(m.month)}: {formatNumber(m.total)} WFH days (limit {m.limit}). You can
                still submit; approvers will see it.
              </p>
            ))}
          </div>
        </div>
      )}
      {warnings.map((w) => (
        <p key={w.message} className="flex items-start gap-1.5 text-pending-text">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {w.message}
        </p>
      ))}
      {errors.length > 0 && (
        <ul
          className="space-y-1 rounded-md border border-primary/40 bg-secondary px-3 py-2 text-destructive"
          aria-label="Problems"
        >
          {errors.map((e) => (
            <li key={e.message} className="flex items-start gap-1.5">
              <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {e.message}
            </li>
          ))}
        </ul>
      )}
      {preview.autoApproveAt && (
        <p className="flex items-start gap-1.5 text-muted-foreground">
          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
          If nobody decides within {workingDays} working day{workingDays === 1 ? '' : 's'}, this
          plan is approved automatically on {fmtDateTime(preview.autoApproveAt)}.
        </p>
      )}
    </div>
  );
}

function SummaryRow({
  label,
  value,
  danger = false,
}: {
  label: string;
  value: string;
  danger?: boolean;
}) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('text-right font-medium tabular', danger ? 'text-primary' : 'text-ink')}>
        {value}
      </dd>
    </>
  );
}
