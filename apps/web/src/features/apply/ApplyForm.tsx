'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  Home,
  Info,
  Loader2,
  Plane,
  Send,
  SunMedium,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api, errorDetails, errorMessage } from '@/lib/api';
import { fmtRange, fmtShort } from '@/lib/dates';
import { qk, useLeaveTypes, useSettings } from '@/lib/queries';
import type { Issue, MyRequestView, RequestPreview, SubmitResponse } from '@/lib/types';
import { cn, days, formatNumber } from '@/lib/utils';
import { DateRangePicker } from './DateRangePicker';

const schema = z
  .object({
    type: z.enum(['LEAVE', 'WFH']),
    leaveTypeId: z.number().int().positive().nullable(),
    startDate: z.string(),
    endDate: z.string(),
    isHalfDay: z.boolean(),
    halfDaySession: z.enum(['FIRST_HALF', 'SECOND_HALF']).nullable(),
    reason: z.string().trim().max(500, 'Keep the reason under 500 characters'),
    overrideReason: z.string().trim().max(500),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'LEAVE' && v.leaveTypeId === null) {
      ctx.addIssue({ code: 'custom', path: ['leaveTypeId'], message: 'Choose a leave type' });
    }
    if (!v.startDate)
      ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'Choose the date(s)' });
    if (v.isHalfDay && v.halfDaySession === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['halfDaySession'],
        message: 'Choose first half or second half',
      });
    }
  });
export type ApplyValues = z.infer<typeof schema>;

const EMPTY: ApplyValues = {
  type: 'LEAVE',
  leaveTypeId: null,
  startDate: '',
  endDate: '',
  isHalfDay: false,
  halfDaySession: null,
  reason: '',
  overrideReason: '',
};

function fromRequest(r: MyRequestView): ApplyValues {
  return {
    type: r.type,
    leaveTypeId: r.leaveType?.id ?? null,
    startDate: r.startDate,
    endDate: r.endDate,
    isHalfDay: r.isHalfDay,
    halfDaySession: r.halfDaySession,
    reason: r.reason ?? '',
    overrideReason: '',
  };
}

/** Debounces a value so the preview is not requested on every click. */
function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export function ApplyForm({
  editing,
  onDone,
}: {
  editing: MyRequestView | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const settings = useSettings();
  const leaveTypes = useLeaveTypes();
  const form = useForm<ApplyValues>({
    resolver: zodResolver(schema),
    defaultValues: editing ? fromRequest(editing) : EMPTY,
  });
  const { control, reset, setValue } = form;

  useEffect(() => {
    reset(editing ? fromRequest(editing) : EMPTY);
  }, [editing, reset]);

  const values = useWatch({ control }) as ApplyValues;
  const halfDayAllowed =
    values.type === 'LEAVE' ? settings.data?.allowHalfDay.leave : settings.data?.allowHalfDay.wfh;

  // Keep the form consistent with the rules as the user changes things.
  useEffect(() => {
    if (values.type === 'WFH' && values.leaveTypeId !== null) setValue('leaveTypeId', null);
  }, [values.type, values.leaveTypeId, setValue]);
  useEffect(() => {
    if (values.isHalfDay && halfDayAllowed === false) setValue('isHalfDay', false);
  }, [values.isHalfDay, halfDayAllowed, setValue]);
  useEffect(() => {
    if (values.isHalfDay && values.startDate && values.endDate !== values.startDate)
      setValue('endDate', values.startDate);
    if (!values.isHalfDay && values.halfDaySession !== null) setValue('halfDaySession', null);
  }, [values.isHalfDay, values.startDate, values.endDate, values.halfDaySession, setValue]);

  const draft = useDebounced({
    type: values.type,
    leaveTypeId: values.type === 'LEAVE' ? values.leaveTypeId : null,
    startDate: values.startDate,
    endDate: values.endDate || values.startDate,
    isHalfDay: values.isHalfDay,
    halfDaySession: values.isHalfDay ? (values.halfDaySession ?? undefined) : undefined,
    ...(editing ? { requestId: editing.id } : {}),
  });
  const previewReady =
    Boolean(draft.startDate) && (draft.type === 'WFH' || draft.leaveTypeId !== null);
  const preview = useQuery({
    queryKey: ['requests', 'preview', draft],
    queryFn: async () => (await api.post<RequestPreview>('/requests/preview', draft)).data,
    enabled: previewReady,
    placeholderData: (previous) => previous,
    staleTime: 10_000,
  });

  const submit = useMutation({
    mutationFn: async (v: ApplyValues) => {
      const body = {
        type: v.type,
        leaveTypeId: v.type === 'LEAVE' ? v.leaveTypeId : null,
        startDate: v.startDate,
        endDate: v.endDate || v.startDate,
        isHalfDay: v.isHalfDay,
        halfDaySession: v.isHalfDay ? v.halfDaySession : null,
        reason: v.reason || null,
        ...(v.overrideReason ? { overrideReason: v.overrideReason } : {}),
      };
      if (editing) return (await api.patch<SubmitResponse>(`/requests/${editing.id}`, body)).data;
      return (await api.post<SubmitResponse>('/requests', body)).data;
    },
    onSuccess: (res) => {
      toast.success(editing ? 'Request updated' : 'Request submitted', {
        description: `${fmtRange(res.request.startDate, res.request.endDate)} · ${days(res.request.totalDays)} · waiting for approval`,
      });
      for (const issue of res.issues.filter((i) => i.severity === 'warning'))
        toast.warning(issue.message);
      void queryClient.invalidateQueries({ queryKey: qk.myRequests });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
      reset(EMPTY);
      onDone();
    },
    onError: (error) => {
      toast.error(errorMessage(error), {
        description: errorDetails(error).slice(1).join(' ') || undefined,
      });
    },
  });

  if (settings.isPending || leaveTypes.isPending) {
    return (
      <Card>
        <CardContent className="space-y-4">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-24 w-full" />
        </CardContent>
      </Card>
    );
  }

  const p = preview.data;
  const issues = previewReady && p ? p.issues : [];
  const blocking = issues.filter((i) => i.severity === 'error');
  const needsOverride = blocking.length > 0 && p?.canOverride === true;
  const submitDisabled =
    submit.isPending ||
    !previewReady ||
    preview.isFetching ||
    !p ||
    (!p.canSubmit && !(needsOverride && values.overrideReason.trim().length >= 5));
  const selectedType = leaveTypes.data?.find((t) => t.id === values.leaveTypeId);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {editing ? 'Edit pending request' : 'New request'}
        </CardTitle>
        <CardDescription>
          {editing
            ? fmtRange(editing.startDate, editing.endDate)
            : 'Leave, work from home or half day'}
        </CardDescription>
        {editing && (
          <CardAction>
            <Button variant="ghost" className="h-11" onClick={onDone}>
              <X /> Cancel edit
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((v) => submit.mutate(v))}
            noValidate
            className="space-y-5"
          >
            <FormField
              control={control}
              name="type"
              render={({ field }) => (
                <FormItem>
                  <FormLabel asChild>
                    <legend>Request type</legend>
                  </FormLabel>
                  <div
                    role="radiogroup"
                    aria-label="Request type"
                    className="grid grid-cols-2 gap-2"
                  >
                    {(
                      [
                        { value: 'LEAVE', label: 'Leave', icon: Plane },
                        { value: 'WFH', label: 'Work from home', icon: Home },
                      ] as const
                    ).map((opt) => (
                      <ChoiceButton
                        key={opt.value}
                        checked={field.value === opt.value}
                        onClick={() => field.onChange(opt.value)}
                      >
                        <opt.icon className="size-4" aria-hidden /> {opt.label}
                      </ChoiceButton>
                    ))}
                  </div>
                </FormItem>
              )}
            />

            {values.type === 'LEAVE' && (
              <FormField
                control={control}
                name="leaveTypeId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Leave type</FormLabel>
                    <Select
                      value={field.value === null ? '' : String(field.value)}
                      onValueChange={(v) => field.onChange(v ? Number(v) : null)}
                    >
                      <FormControl>
                        <SelectTrigger className="h-11 w-full">
                          <SelectValue placeholder="Choose leave type" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {(leaveTypes.data ?? []).map((t) => (
                          <SelectItem key={t.id} value={String(t.id)}>
                            {t.name}
                            {!t.hasBalance && (
                              <span className="text-muted-foreground"> (no balance)</span>
                            )}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedType && !selectedType.hasBalance && (
                      <FormDescription>
                        {selectedType.name} leave has no quota and does not use your balance
                        {selectedType.isPaid ? '' : '; these days are unpaid'}.
                      </FormDescription>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={control}
              name="startDate"
              render={({ field, fieldState }) => (
                <FormItem>
                  <FormLabel htmlFor="dates">{values.isHalfDay ? 'Date' : 'Dates'}</FormLabel>
                  <DateRangePicker
                    id="dates"
                    start={field.value}
                    end={values.endDate}
                    single={values.isHalfDay}
                    weekendDays={settings.data?.weekendDays ?? [0, 6]}
                    invalid={Boolean(fieldState.error)}
                    onChange={(s, e) => {
                      field.onChange(s);
                      setValue('endDate', e, { shouldValidate: false });
                    }}
                  />
                  <FormDescription>
                    Weekends and company holidays are not counted and cannot be picked. Past dates
                    are allowed.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            {halfDayAllowed && (
              <div className="space-y-3 rounded-md border p-3">
                <FormField
                  control={control}
                  name="isHalfDay"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center justify-between gap-3">
                      <FormLabel className="flex items-center gap-2">
                        <SunMedium className="size-4 text-muted-foreground" aria-hidden /> Half day
                        <span className="font-normal text-muted-foreground">(single date)</span>
                      </FormLabel>
                      <FormControl>
                        <Switch checked={field.value} onCheckedChange={field.onChange} />
                      </FormControl>
                    </FormItem>
                  )}
                />
                {values.isHalfDay && (
                  <FormField
                    control={control}
                    name="halfDaySession"
                    render={({ field }) => (
                      <FormItem>
                        <div
                          role="radiogroup"
                          aria-label="Half-day session"
                          className="grid grid-cols-2 gap-2"
                        >
                          {(
                            [
                              { value: 'FIRST_HALF', label: 'First half (AM)' },
                              { value: 'SECOND_HALF', label: 'Second half (PM)' },
                            ] as const
                          ).map((opt) => (
                            <ChoiceButton
                              key={opt.value}
                              checked={field.value === opt.value}
                              onClick={() => field.onChange(opt.value)}
                            >
                              {opt.label}
                            </ChoiceButton>
                          ))}
                        </div>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </div>
            )}

            <PreviewBox
              ready={previewReady}
              loading={preview.isFetching && !p}
              preview={p}
              type={values.type}
            />
            <IssueList issues={issues} />

            {needsOverride && (
              <FormField
                control={control}
                name="overrideReason"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Override reason</FormLabel>
                    <FormControl>
                      <Textarea rows={2} {...field} />
                    </FormControl>
                    <FormDescription>
                      You may submit despite the rule above. The override and this reason are
                      recorded in the audit log.
                    </FormDescription>
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={control}
              name="reason"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Reason</FormLabel>
                  <FormControl>
                    <Textarea rows={3} maxLength={500} {...field} />
                  </FormControl>
                  <FormDescription>Optional</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <Button type="submit" size="lg" className="h-11 w-full" disabled={submitDisabled}>
              {submit.isPending ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Send aria-hidden />
              )}
              {editing ? 'Save changes' : 'Submit request'}
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}

function ChoiceButton({
  checked,
  onClick,
  children,
}: {
  checked: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onClick}
      className={cn(
        'flex h-12 items-center justify-center gap-2 rounded-md border text-sm font-medium transition-colors',
        checked
          ? 'border-primary bg-secondary text-secondary-foreground'
          : 'bg-white text-body hover:bg-muted',
      )}
    >
      {children}
    </button>
  );
}

function PreviewBox({
  ready,
  loading,
  preview,
  type,
}: {
  ready: boolean;
  loading: boolean;
  preview: RequestPreview | undefined;
  type: 'LEAVE' | 'WFH';
}) {
  if (!ready) {
    return (
      <p className="rounded-md bg-muted px-3 py-2.5 text-sm text-muted-foreground">
        Choose {type === 'LEAVE' ? 'a leave type and ' : ''}dates to see the working days and
        balance.
      </p>
    );
  }
  if (loading || !preview) return <Skeleton className="h-16 w-full" />;
  return (
    <dl className="grid grid-cols-2 gap-3 rounded-md bg-muted px-3 py-3 text-sm" aria-live="polite">
      <div>
        <dt className="text-muted-foreground">Total working days</dt>
        <dd className="text-xl font-semibold text-ink tabular">
          {formatNumber(preview.totalDays)}
        </dd>
      </div>
      {type === 'LEAVE' && preview.balance.length > 0 ? (
        <div>
          <dt className="text-muted-foreground">Balance after this request</dt>
          {preview.balance.map((b) => (
            <dd
              key={b.year}
              className={cn(
                'text-xl font-semibold tabular',
                b.after < 0 ? 'text-primary' : 'text-ink',
              )}
            >
              {formatNumber(b.after)}
              <span className="ml-1 text-xs font-normal text-muted-foreground">
                {preview.leaveType?.name} {preview.balance.length > 1 ? b.year : ''} (now{' '}
                {formatNumber(b.remaining)})
              </span>
            </dd>
          ))}
        </div>
      ) : type === 'LEAVE' ? (
        <div>
          <dt className="text-muted-foreground">Balance</dt>
          <dd className="text-sm text-ink">
            {preview.leaveType?.name ?? 'This'} leave does not use a balance
          </dd>
        </div>
      ) : (
        <div>
          <dt className="text-muted-foreground">WFH this month</dt>
          {preview.wfhLimit.length > 0 ? (
            preview.wfhLimit.map((m) => (
              <dd
                key={m.month}
                className={cn(
                  'text-xl font-semibold tabular',
                  m.exceeds ? 'text-pending-text' : 'text-ink',
                )}
              >
                {formatNumber(m.total)}
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  of {m.limit}
                  {preview.wfhLimit.length > 1
                    ? ` in ${fmtShort(`${m.month}-01`).split(' ')[1]}`
                    : ''}
                </span>
              </dd>
            ))
          ) : (
            <dd className="text-sm text-ink">No monthly limit</dd>
          )}
        </div>
      )}
    </dl>
  );
}

function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="space-y-2">
      {issues.map((i) =>
        i.severity === 'error' ? (
          <Alert key={`${i.code}-${i.message}`} variant="destructive">
            <AlertCircle aria-hidden />
            <AlertDescription>{i.message}</AlertDescription>
          </Alert>
        ) : i.severity === 'warning' ? (
          <Alert
            key={`${i.code}-${i.message}`}
            className="border-pending/50 bg-pending-tint text-pending-text [&>svg]:text-pending"
          >
            <AlertTriangle aria-hidden />
            {i.code === 'WFH_LIMIT' && <AlertTitle>Over the monthly WFH limit</AlertTitle>}
            <AlertDescription className="text-pending-text">{i.message}</AlertDescription>
          </Alert>
        ) : (
          <Alert key={`${i.code}-${i.message}`}>
            <Info aria-hidden />
            <AlertDescription>{i.message}</AlertDescription>
          </Alert>
        ),
      )}
    </div>
  );
}
