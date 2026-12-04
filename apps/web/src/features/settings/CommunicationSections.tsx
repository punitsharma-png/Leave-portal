'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Loader2, Mail, Send, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { api, errorMessage } from '@/lib/api';
import type { Settings } from '@/lib/types';
import { SwitchLine } from './LeaveTypesSection';
import { Section, useSaveSettings, whole } from './section';

/** An event missing from the stored setting: every channel on (the server default). */
const ALL_ON = { inApp: true, email: true, push: true };

/** Every event, in the order the table shows them. */
export const EVENT_LABELS: { key: string; label: string; emailable: boolean }[] = [
  { key: 'request.submitted', label: 'Request submitted (to approvers)', emailable: true },
  { key: 'request.approved', label: 'Request approved (+ announcement)', emailable: true },
  { key: 'request.rejected', label: 'Request rejected', emailable: true },
  { key: 'request.cancelled', label: 'Request cancelled', emailable: false },
  { key: 'compoff.submitted', label: 'Comp-off request submitted (to approvers)', emailable: true },
  { key: 'compoff.approved', label: 'Comp-off approved (to the employee)', emailable: true },
  { key: 'compoff.rejected', label: 'Comp-off rejected (to the employee)', emailable: true },
  { key: 'plan.submitted', label: 'Planned leave submitted', emailable: true },
  { key: 'plan.approved', label: 'Planned leave approved (+ announcement)', emailable: true },
  { key: 'plan.auto_approved', label: 'Planned leave approved automatically', emailable: true },
  { key: 'plan.rejected', label: 'Planned leave rejected', emailable: true },
  { key: 'plan.cancelled', label: 'Planned leave cancelled', emailable: false },
  { key: 'plan.auto_approval_reminder', label: 'Auto-approval reminder', emailable: false },
  { key: 'plan.auto_approval_skipped', label: 'Auto-approval skipped', emailable: false },
];

export function PlannedLeaveSection({ settings }: { settings: Settings }) {
  const [enabled, setEnabled] = useState(settings.plannedLeaveEnabled);
  const [auto, setAuto] = useState(settings.plannedLeaveAutoApproveEnabled);
  const [daysValue, setDays] = useState(String(settings.plannedLeaveAutoApproveWorkingDays));
  const [remind, setRemind] = useState(settings.plannedLeaveReminderEnabled);
  const [maxDays, setMaxDays] = useState(String(settings.plannedLeaveMaxCalendarDays));
  const [past, setPast] = useState(settings.plannedLeaveAllowPastDates);
  const save = useSaveSettings();
  const wd = whole(daysValue, 1, 30);
  const md = whole(maxDays, 1, 366);
  const error =
    wd === undefined
      ? 'Auto-approval: 1-30 working days'
      : md === undefined
        ? 'Longest plan: 1-366 days'
        : undefined;
  const changes: Partial<Settings> = {};
  if (enabled !== settings.plannedLeaveEnabled) changes.plannedLeaveEnabled = enabled;
  if (auto !== settings.plannedLeaveAutoApproveEnabled)
    changes.plannedLeaveAutoApproveEnabled = auto;
  if (wd !== undefined && wd !== settings.plannedLeaveAutoApproveWorkingDays)
    changes.plannedLeaveAutoApproveWorkingDays = wd;
  if (remind !== settings.plannedLeaveReminderEnabled) changes.plannedLeaveReminderEnabled = remind;
  if (md !== undefined && md !== settings.plannedLeaveMaxCalendarDays)
    changes.plannedLeaveMaxCalendarDays = md;
  if (past !== settings.plannedLeaveAllowPastDates) changes.plannedLeaveAllowPastDates = past;
  return (
    <Section
      title="Planned leave"
      description="Multi-day plans mixing Leave, WFH and Office days, decided in one go."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      error={error}
      onSave={() => save.mutate(changes)}
    >
      <SwitchLine
        id="s-plans"
        label="Planned leave"
        hint="Shows the Planned leave tab on Apply."
        checked={enabled}
        onChange={setEnabled}
      />
      <SwitchLine
        id="s-plan-auto"
        label="Approve automatically"
        hint="A pending plan nobody decides in time is approved (balance and dates are re-checked first)."
        checked={auto}
        onChange={setAuto}
      />
      <Field
        id="s-plan-days"
        label="Wait before auto-approval (working days)"
        hint="Weekends and company holidays are skipped."
      >
        <Input
          id="s-plan-days"
          inputMode="numeric"
          className="h-11 max-w-32"
          value={daysValue}
          onChange={(e) => setDays(e.target.value)}
          disabled={!auto}
        />
      </Field>
      <SwitchLine
        id="s-plan-remind"
        label="Remind approvers"
        hint="In-app reminder when one working day is left."
        checked={remind}
        onChange={setRemind}
      />
      <Field id="s-plan-max" label="Longest plan (calendar days)">
        <Input
          id="s-plan-max"
          inputMode="numeric"
          className="h-11 max-w-32"
          value={maxDays}
          onChange={(e) => setMaxDays(e.target.value)}
        />
      </Field>
      <SwitchLine
        id="s-plan-past"
        label="Allow plans in the past"
        hint="Off: a plan must start today or later."
        checked={past}
        onChange={setPast}
      />
    </Section>
  );
}

export function NotificationsSection({ settings }: { settings: Settings }) {
  const [channels, setChannels] = useState(settings.notificationChannels);
  const [announce, setAnnounce] = useState(settings.announceToEveryone);
  const [showType, setShowType] = useState(settings.announceShowLeaveType);
  const [batch, setBatch] = useState(String(settings.announcementBatchSize));
  const [retention, setRetention] = useState(String(settings.notificationRetentionDays));
  const save = useSaveSettings();
  const b = whole(batch, 1, 500);
  const r = whole(retention, 1, 3650);
  const error =
    b === undefined ? 'Batch size: 1-500' : r === undefined ? 'Retention: 1-3650 days' : undefined;
  const changes: Partial<Settings> = {};
  if (JSON.stringify(channels) !== JSON.stringify(settings.notificationChannels))
    changes.notificationChannels = channels;
  if (announce !== settings.announceToEveryone) changes.announceToEveryone = announce;
  if (showType !== settings.announceShowLeaveType) changes.announceShowLeaveType = showType;
  if (b !== undefined && b !== settings.announcementBatchSize) changes.announcementBatchSize = b;
  if (r !== undefined && r !== settings.notificationRetentionDays)
    changes.notificationRetentionDays = r;
  const toggle = (key: string, channel: 'inApp' | 'email' | 'push', value: boolean) =>
    setChannels((c) => {
      const current = c[key] ?? ALL_ON;
      return { ...c, [key]: { ...current, [channel]: value } };
    });

  return (
    <Section
      title="Notifications"
      description="Which events notify people: in the app, by email, and as phone notifications while the app is closed (Push)."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      error={error}
      onSave={() => save.mutate(changes)}
    >
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <caption className="sr-only">Channels per event</caption>
          <thead className="bg-muted text-left text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Event
              </th>
              <th scope="col" className="w-20 px-3 py-2 text-center font-medium">
                In-app
              </th>
              <th scope="col" className="w-20 px-3 py-2 text-center font-medium">
                Email
              </th>
              <th scope="col" className="w-20 px-3 py-2 text-center font-medium">
                Push
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {EVENT_LABELS.map((e) => {
              const c = { ...ALL_ON, ...channels[e.key] };
              return (
                <tr key={e.key}>
                  <th scope="row" className="px-3 py-2 text-left font-normal text-ink">
                    {e.label}
                  </th>
                  <td className="px-3 py-2 text-center">
                    <Switch
                      checked={c.inApp}
                      onCheckedChange={(v) => toggle(e.key, 'inApp', v)}
                      aria-label={`${e.label}: in-app`}
                    />
                  </td>
                  <td className="px-3 py-2 text-center">
                    {e.emailable ? (
                      <Switch
                        checked={c.email}
                        onCheckedChange={(v) => toggle(e.key, 'email', v)}
                        aria-label={`${e.label}: email`}
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">In-app only</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {/* A push copies an in-app notification, so it needs In-app on. */}
                    <Switch
                      checked={c.push && c.inApp}
                      disabled={!c.inApp}
                      onCheckedChange={(v) => toggle(e.key, 'push', v)}
                      aria-label={`${e.label}: push`}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SwitchLine
        id="s-announce"
        label="Announce approved leave and WFH to everyone"
        hint="Tells colleagues about upcoming absences (a deliberate exception to presence visibility). Never includes the reason."
        checked={announce}
        onChange={setAnnounce}
      />
      <SwitchLine
        id="s-announce-type"
        label="Show the leave type in announcements"
        hint="Off: announcements only say “on leave” or “WFH”."
        checked={showType}
        onChange={setShowType}
        disabled={!announce}
      />
      <Field
        id="s-batch"
        label="Announcement batch size"
        hint="BCC recipients per email. Keep it within Google's sending limits."
      >
        <Input
          id="s-batch"
          inputMode="numeric"
          className="h-11 max-w-32"
          value={batch}
          onChange={(e) => setBatch(e.target.value)}
          disabled={!announce}
        />
      </Field>
      <Field id="s-retention" label="Keep read notifications (days)">
        <Input
          id="s-retention"
          inputMode="numeric"
          className="h-11 max-w-32"
          value={retention}
          onChange={(e) => setRetention(e.target.value)}
        />
      </Field>
    </Section>
  );
}

interface EmailStatus {
  transport: 'gmail' | 'console';
  sender: string;
  fromName: string;
  lastSentAt: string | null;
  failedLast24h: number;
}

export function EmailStatusCard() {
  const status = useQuery({
    queryKey: ['admin', 'email', 'status'],
    queryFn: async () => (await api.get<EmailStatus>('/admin/email/status')).data,
  });
  const [to, setTo] = useState('');
  const test = useMutation({
    mutationFn: async () =>
      (await api.post<{ status: string; lastError: string | null }>('/admin/email/test', { to }))
        .data,
    onSuccess: (r) => {
      if (r.status === 'SENT') toast.success(`Test email sent to ${to}`);
      else toast.error(`Not sent: ${r.lastError ?? r.status}`);
      void status.refetch();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const s = status.data;
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="text-base">
          <h2>Email</h2>
        </CardTitle>
        <CardDescription>Delivery through Google Workspace (Gmail API).</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!s ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-muted-foreground">Transport</dt>
            <dd className="font-medium text-ink">
              {s.transport === 'gmail'
                ? 'Gmail API'
                : 'Console (development: emails are only printed)'}
            </dd>
            <dt className="text-muted-foreground">Sender</dt>
            <dd className="font-medium break-all text-ink">
              “{s.fromName}” &lt;{s.sender}&gt;
            </dd>
            <dt className="text-muted-foreground">Last sent</dt>
            <dd className="font-medium text-ink">
              {s.lastSentAt ? new Date(s.lastSentAt).toLocaleString() : 'Never'}
            </dd>
            <dt className="text-muted-foreground">Failed (24 h)</dt>
            <dd
              className={
                s.failedLast24h > 0
                  ? 'flex items-center gap-1 font-medium text-primary'
                  : 'flex items-center gap-1 font-medium text-approved-text'
              }
            >
              {s.failedLast24h > 0 ? (
                <TriangleAlert className="size-4" aria-hidden />
              ) : (
                <CheckCircle2 className="size-4" aria-hidden />
              )}
              {s.failedLast24h}
              {s.failedLast24h > 0 && (
                <Link href="/admin/email?status=FAILED" className="ml-1 underline">
                  See the email log
                </Link>
              )}
            </dd>
          </dl>
        )}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (to.trim()) test.mutate();
          }}
        >
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor="s-test-to" className="text-sm font-medium text-ink">
              Send a test email to
            </label>
            <Input
              id="s-test-to"
              type="email"
              className="h-11"
              placeholder="you@yourcompany.com"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
          <Button type="submit" className="h-11" disabled={!to.trim() || test.isPending}>
            {test.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Send aria-hidden />
            )}
            Send test email
          </Button>
        </form>
        <Link
          href="/admin/email"
          className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary"
        >
          <Mail className="size-4" aria-hidden /> Open the email log
        </Link>
      </CardContent>
    </Card>
  );
}
