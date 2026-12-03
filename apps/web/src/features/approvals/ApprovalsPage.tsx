'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  Filter,
  Inbox,
  Loader2,
  RotateCcw,
  Search,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, PageHeader } from '@/components/page';
import { StatusBadge, Tag, TypeBadge, WarningTag } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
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
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { fmtRange, fmtShort, toDate } from '@/lib/dates';
import { qk, useSettings } from '@/lib/queries';
import { CompOffApprovalsPanel } from '@/features/comp-off/CompOffApprovalsPanel';
import { PlanApprovalCard } from '@/features/plans/PlanApprovalCard';
import type { ApprovalItem, ApprovalListItem } from '@/lib/types';
import { useSearchParams } from 'next/navigation';
import { useUrlFilters } from '@/lib/url';
import { days, formatNumber } from '@/lib/utils';
import { format } from 'date-fns';

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
type Status = (typeof STATUSES)[number];
type Action = 'approve' | 'reject' | 'reverse';
const FILTER_KEYS = [
  'status',
  'q',
  'department',
  'type',
  'leaveTypeId',
  'from',
  'to',
  'flag',
  'id',
  'plan',
  'scope',
] as const;
const ALL = '__all__';

export const FLAG_LABELS: Record<string, string> = {
  WFH_LIMIT: 'Over the WFH limit',
  OVER_BALANCE: 'Over balance',
  OLD_PENDING: 'Waiting a long time',
  LINKED_HR: "HR staff's own requests",
};

/** The API query for the current URL filters (status defaults to PENDING). */
export function buildQuery(values: Partial<Record<(typeof FILTER_KEYS)[number], string>>): string {
  const status = values.status ?? '';
  const params = new URLSearchParams({
    status: (STATUSES as readonly string[]).includes(status) ? status : 'PENDING',
  });
  for (const key of FILTER_KEYS) {
    if (key === 'status') continue;
    const v = (values[key] ?? '').trim();
    if (v) params.set(key, v);
  }
  return params.toString();
}

export function ApprovalsPage() {
  const { values, set } = useUrlFilters(FILTER_KEYS);
  const status: Status = (STATUSES as readonly string[]).includes(values.status)
    ? (values.status as Status)
    : 'PENDING';
  const [showFilters, setShowFilters] = useState(false);
  // A notification link opens the comp-off tab: /approvals?section=comp-off
  const searchParams = useSearchParams();
  const [section, setSection] = useState<'requests' | 'comp-off'>(
    searchParams.get('section') === 'comp-off' ? 'comp-off' : 'requests',
  );
  const settings = useSettings();
  const compOffEnabled = settings.data?.compOffEnabled ?? false;
  const activeSection = compOffEnabled ? section : 'requests';
  const [acting, setActing] = useState<{ item: ApprovalItem; action: Action } | null>(null);
  const query = buildQuery(values);
  const rangeInvalid = Boolean(values.from && values.to && values.to < values.from);

  const list = useQuery({
    queryKey: [...qk.approvals, query],
    queryFn: async () => (await api.get<ApprovalListItem[]>(`/approvals?${query}`)).data,
    enabled: activeSection === 'requests' && !rangeInvalid,
    placeholderData: (previous) => previous,
  });
  const options = useQuery({
    queryKey: [...qk.approvals, 'filters'],
    queryFn: async () =>
      (
        await api.get<{ departments: string[]; leaveTypes: { id: number; name: string }[] }>(
          '/approvals/filters',
        )
      ).data,
    enabled: activeSection === 'requests',
    staleTime: 5 * 60_000,
  });
  const activeFilters = (
    ['department', 'type', 'leaveTypeId', 'from', 'to', 'scope'] as const
  ).filter((k) => values[k] !== '').length;

  return (
    <>
      <PageHeader
        title="Approvals"
        description="Requests you can decide, based on the approval routing and reporting hierarchy."
        actions={
          compOffEnabled ? (
            <div className="flex gap-2">
              <Button
                variant={activeSection === 'requests' ? 'default' : 'outline'}
                className="h-11"
                onClick={() => setSection('requests')}
              >
                Leave &amp; WFH
              </Button>
              <Button
                variant={activeSection === 'comp-off' ? 'default' : 'outline'}
                className="h-11"
                onClick={() => setSection('comp-off')}
              >
                Comp-off claims
              </Button>
            </div>
          ) : undefined
        }
      />

      {activeSection === 'comp-off' ? (
        <CompOffApprovalsPanel />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-3">
            <Tabs value={status} onValueChange={(v) => set({ status: v, id: null, plan: null })}>
              <TabsList className="h-11 w-full sm:w-auto">
                {STATUSES.map((s) => (
                  <TabsTrigger
                    key={s}
                    value={s}
                    className="flex-1 px-2 text-[13px] sm:px-3 sm:text-sm"
                  >
                    {s.charAt(0) + s.slice(1).toLowerCase()}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={values.q}
                  onChange={(e) => set({ q: e.target.value })}
                  placeholder="Search employee name or code"
                  aria-label="Search employee"
                  className="h-11 pl-9"
                />
              </div>
              <Button
                variant="outline"
                className="h-11"
                onClick={() => setShowFilters((s) => !s)}
                aria-expanded={showFilters}
                aria-controls="approval-filters"
              >
                <Filter /> Filters{activeFilters > 0 ? ` (${activeFilters})` : ''}
              </Button>
            </div>

            {(values.flag || values.id || values.plan) && (
              <div className="flex flex-wrap items-center gap-2" aria-label="Active shortcuts">
                {values.flag && (
                  <Badge variant="secondary" className="h-8 gap-1 pr-1">
                    {FLAG_LABELS[values.flag] ?? values.flag}
                    <button
                      type="button"
                      className="-my-2.5 -mr-2 flex size-11 items-center justify-center rounded-full hover:bg-white"
                      aria-label="Remove this filter"
                      onClick={() => set({ flag: null })}
                    >
                      <X className="size-3.5" />
                    </button>
                  </Badge>
                )}
                {values.plan && (
                  <Badge variant="secondary" className="h-8 gap-1 pr-1">
                    One plan
                    <button
                      type="button"
                      className="-my-2.5 -mr-2 flex size-11 items-center justify-center rounded-full hover:bg-white"
                      aria-label="Show everything"
                      onClick={() => set({ plan: null })}
                    >
                      <X className="size-3.5" />
                    </button>
                  </Badge>
                )}
                {values.id && (
                  <Badge variant="secondary" className="h-8 gap-1 pr-1">
                    One request
                    <button
                      type="button"
                      className="-my-2.5 -mr-2 flex size-11 items-center justify-center rounded-full hover:bg-white"
                      aria-label="Show all requests"
                      onClick={() => set({ id: null })}
                    >
                      <X className="size-3.5" />
                    </button>
                  </Badge>
                )}
              </div>
            )}

            {showFilters && (
              <Card id="approval-filters">
                <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <FilterSelect
                    id="f-dept"
                    label="Department"
                    value={values.department}
                    onChange={(v) => set({ department: v })}
                    options={(options.data?.departments ?? []).map((d) => ({ value: d, label: d }))}
                  />
                  <FilterSelect
                    id="f-type"
                    label="Type"
                    value={values.type}
                    onChange={(v) => set({ type: v })}
                    options={[
                      { value: 'LEAVE', label: 'Leave' },
                      { value: 'WFH', label: 'WFH' },
                      { value: 'HALF_DAY', label: 'Half day' },
                      { value: 'PLAN', label: 'Planned leave' },
                    ]}
                  />
                  <FilterSelect
                    id="f-lt"
                    label="Leave type"
                    value={values.leaveTypeId}
                    onChange={(v) => set({ leaveTypeId: v })}
                    options={(options.data?.leaveTypes ?? []).map((t) => ({
                      value: String(t.id),
                      label: t.name,
                    }))}
                  />
                  <div className="space-y-1">
                    <Label htmlFor="f-from">From</Label>
                    <Input
                      id="f-from"
                      type="date"
                      className="h-11"
                      value={values.from}
                      onChange={(e) => set({ from: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="f-to">To</Label>
                    <Input
                      id="f-to"
                      type="date"
                      className="h-11"
                      value={values.to}
                      onChange={(e) => set({ to: e.target.value })}
                      aria-invalid={rangeInvalid || undefined}
                    />
                    {rangeInvalid && (
                      <p className="text-sm text-destructive">“To” must be after “From”</p>
                    )}
                  </div>
                  <FilterSelect
                    id="f-scope"
                    label="Scope"
                    value={values.scope}
                    onChange={(v) => set({ scope: v })}
                    options={[{ value: 'team', label: 'My direct reports only' }]}
                  />
                  {activeFilters > 0 && (
                    <div className="sm:col-span-2 lg:col-span-5">
                      <Button
                        variant="link"
                        className="h-11 px-0"
                        onClick={() =>
                          set({
                            department: null,
                            type: null,
                            leaveTypeId: null,
                            from: null,
                            to: null,
                            scope: null,
                          })
                        }
                      >
                        Clear filters
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          {list.isPending ? (
            <div className="grid gap-3 md:grid-cols-2">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-48 rounded-xl" />
              ))}
            </div>
          ) : list.isError ? (
            <Card>
              <EmptyState
                icon={Inbox}
                title="Could not load requests"
                description={errorMessage(list.error)}
              />
            </Card>
          ) : (list.data ?? []).length === 0 ? (
            <Card>
              <EmptyState
                icon={Inbox}
                title={
                  status === 'PENDING'
                    ? 'Nothing waiting for you'
                    : `No ${status.toLowerCase()} requests`
                }
                description={
                  status === 'PENDING'
                    ? 'New requests you can decide appear here.'
                    : 'Try a different filter.'
                }
              />
            </Card>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {(list.data ?? []).map((item) =>
                item.kind === 'PLAN' ? (
                  <PlanApprovalCard key={item.id} item={item} />
                ) : (
                  <ApprovalCard
                    key={item.id}
                    item={item}
                    onAct={(action) => setActing({ item, action })}
                  />
                ),
              )}
            </ul>
          )}

          <DecisionDialog acting={acting} onClose={() => setActing(null)} />
        </>
      )}
    </>
  );
}

function FilterSelect({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? '' : v)}>
        <SelectTrigger id={id} className="h-11 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** "Sneha Reddy has already taken 2 WFH days in December (limit 2). This request makes it 3." */
export function wfhApproverMessage(item: ApprovalItem): string[] {
  if (!item.wfhLimit) return [];
  return item.wfhLimit.months
    .filter((m) => m.exceeds)
    .map((m) => {
      const month = format(toDate(`${m.month}-01`), 'MMMM');
      const n = formatNumber(m.taken);
      return `${item.user.name} has already taken ${n} WFH day${m.taken === 1 ? '' : 's'} in ${month} (limit ${m.limit}). This request makes it ${formatNumber(m.total)}.`;
    });
}

function ApprovalCard({ item: r, onAct }: { item: ApprovalItem; onAct: (a: Action) => void }) {
  const wfh = wfhApproverMessage(r);
  return (
    <li>
      <Card className="flex h-full flex-col gap-3">
        <CardHeader className="flex flex-row items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold text-ink">{r.user.name}</p>
            <p className="text-xs text-muted-foreground">
              {r.user.empCode}
              {r.user.department ? ` · ${r.user.department}` : ''}
            </p>
          </div>
          <StatusBadge status={r.status} />
        </CardHeader>

        <CardContent className="space-y-2 text-sm">
          <TypeBadge
            type={r.type}
            leaveType={r.leaveType?.name}
            isHalfDay={r.isHalfDay}
            halfDaySession={r.halfDaySession}
          />
          <p className="font-medium text-ink tabular">
            {fmtRange(r.startDate, r.endDate)}{' '}
            <span className="font-normal text-muted-foreground">· {days(r.totalDays)}</span>
          </p>
          {r.reason && <p className="text-body">{r.reason}</p>}
          {r.balance && r.leaveType?.hasBalance !== false && (
            <p className="text-body">
              {r.leaveType?.name} balance left:{' '}
              {r.balance.map((b, i) => (
                <span
                  key={b.year}
                  className={
                    b.remaining < 0 ? 'font-semibold text-primary' : 'font-semibold text-ink'
                  }
                >
                  {i > 0 && ', '}
                  {formatNumber(b.remaining)}
                  {r.balance && r.balance.length > 1 ? ` (${b.year})` : ''}
                </span>
              ))}
            </p>
          )}

          {wfh.length > 0 && r.wfhLimit && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-md border border-pending/40 bg-pending-tint px-3 py-2 text-pending-text"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-label="Warning" />
              <div className="space-y-1">
                {wfh.map((line) => (
                  <p key={line}>{line}</p>
                ))}
                {r.wfhLimit.months
                  .filter((m) => m.exceeds && m.takenDates.length > 0)
                  .map((m) => (
                    <p key={m.month} className="text-xs">
                      Already:{' '}
                      {m.takenDates
                        .map((d) => `${fmtShort(d.date)}${d.isHalfDay ? ' (half)' : ''}`)
                        .join(', ')}
                    </p>
                  ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {r.overBalance && <WarningTag>Over balance</WarningTag>}
            {r.selfApproval && (
              <Tag
                icon={ShieldAlert}
                className="border-pending/40 bg-pending-tint text-pending-text"
              >
                Your own request (no other approver)
              </Tag>
            )}
          </div>

          {r.teamAway.people.length > 0 && (
            <p
              className={
                r.teamAway.warning
                  ? 'flex items-start gap-1.5 rounded-md bg-pending-tint px-2.5 py-2 text-pending-text'
                  : 'flex items-start gap-1.5 text-muted-foreground'
              }
            >
              {r.teamAway.warning ? (
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              ) : (
                <Users className="mt-0.5 size-4 shrink-0" aria-hidden />
              )}
              <span>
                {r.teamAway.warning && <strong>Many teammates away. </strong>}
                Also away in {r.user.department}:{' '}
                {r.teamAway.people
                  .map(
                    (p) =>
                      `${p.name} (${p.type === 'WFH' ? 'WFH' : 'leave'}${p.isHalfDay ? ', half' : ''})`,
                  )
                  .join(', ')}
              </span>
            </p>
          )}
          {r.decision && r.status !== 'PENDING' && (
            <p className="text-xs text-muted-foreground">
              {r.status === 'APPROVED'
                ? 'Approved'
                : r.status === 'REJECTED'
                  ? 'Rejected'
                  : 'Cancelled'}{' '}
              {r.decision.approver ? `by ${r.decision.approver.name}` : 'automatically'}
              {r.decision.comments ? `: "${r.decision.comments}"` : ''}
            </p>
          )}
        </CardContent>

        <CardFooter className="mt-auto">
          {r.status === 'PENDING' && (
            <div className="grid w-full grid-cols-2 gap-2">
              <Button
                variant="outline"
                className="h-11 border-primary/40 text-primary hover:bg-secondary"
                onClick={() => onAct('reject')}
              >
                <X /> Reject
              </Button>
              <Button
                className="h-11 bg-approved text-white hover:bg-approved-text"
                onClick={() => onAct('approve')}
              >
                <Check /> Approve
              </Button>
            </div>
          )}
          {r.status === 'APPROVED' && (
            <Button variant="outline" className="h-11 w-full" onClick={() => onAct('reverse')}>
              <RotateCcw /> Reverse approval
            </Button>
          )}
        </CardFooter>
      </Card>
    </li>
  );
}

const ACTION_TEXT: Record<
  Action,
  { title: string; confirm: string; requireComment: boolean; done: string; note: string }
> = {
  approve: {
    title: 'Approve request',
    confirm: 'Approve',
    requireComment: false,
    done: 'Request approved',
    note: 'Leave days move from pending to used, even for past dates.',
  },
  reject: {
    title: 'Reject request',
    confirm: 'Reject',
    requireComment: true,
    done: 'Request rejected',
    note: 'The employee sees your comment. Pending days are released.',
  },
  reverse: {
    title: 'Reverse approval',
    confirm: 'Reverse and refund',
    requireComment: true,
    done: 'Approval reversed and balance refunded',
    note: 'The request is cancelled and the used days are refunded.',
  },
};

function DecisionDialog({
  acting,
  onClose,
}: {
  acting: { item: ApprovalItem; action: Action } | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const [touched, setTouched] = useState(false);
  const text = acting ? ACTION_TEXT[acting.action] : null;
  const commentError =
    text?.requireComment && comment.trim().length < 3
      ? 'A comment of at least 3 characters is required'
      : undefined;

  const close = () => {
    setComment('');
    setTouched(false);
    onClose();
  };

  const decide = useMutation({
    mutationFn: async ({ item, action }: { item: ApprovalItem; action: Action }) =>
      (
        await api.post(
          `/approvals/${item.id}/${action}`,
          comment.trim() ? { comment: comment.trim() } : {},
        )
      ).data,
    onSuccess: (_data, vars) => {
      toast.success(ACTION_TEXT[vars.action].done);
      void queryClient.invalidateQueries({ queryKey: qk.approvals });
      void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      close();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      void queryClient.invalidateQueries({ queryKey: qk.approvals });
    },
  });

  return (
    <Dialog open={acting !== null} onOpenChange={(o) => !o && close()}>
      {acting && text && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>
              {acting.item.user.name} · {fmtRange(acting.item.startDate, acting.item.endDate)} ·{' '}
              {days(acting.item.totalDays)}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-body">{text.note}</p>
          {wfhApproverMessage(acting.item).map((line) => (
            <p key={line} className="flex items-start gap-1.5 text-sm text-pending-text">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {line}
            </p>
          ))}
          <div className="space-y-1.5">
            <Label htmlFor="decisionComment">
              Comment{text.requireComment && <span className="text-primary"> *</span>}
            </Label>
            <Textarea
              id="decisionComment"
              rows={3}
              maxLength={500}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              aria-invalid={touched && commentError ? true : undefined}
              aria-describedby={touched && commentError ? 'decisionComment-error' : undefined}
              autoFocus
            />
            {touched && commentError ? (
              <p id="decisionComment-error" className="text-sm text-destructive">
                {commentError}
              </p>
            ) : (
              !text.requireComment && <p className="text-sm text-muted-foreground">Optional</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={close}>
              Back
            </Button>
            <Button
              className={
                acting.action === 'approve'
                  ? 'h-11 bg-approved text-white hover:bg-approved-text'
                  : 'h-11'
              }
              disabled={decide.isPending}
              onClick={() => {
                setTouched(true);
                if (!commentError) decide.mutate(acting);
              }}
            >
              {decide.isPending && <Loader2 className="animate-spin" aria-hidden />}
              {text.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
