'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/page';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
import { api, errorMessage } from '@/lib/api';
import { WEEKDAYS_LONG } from '@/lib/dates';
import { qk, useLeaveTypes, useSettings } from '@/lib/queries';
import {
  type ApprovalRouting,
  REQUESTER_GROUPS,
  type RequesterGroup,
  type RoleView,
  type Settings,
  type WfhLimitMode,
} from '@/lib/types';
import { LeaveTypesSection, SwitchLine } from './LeaveTypesSection';
import {
  EmailStatusCard,
  NotificationsSection,
  PlannedLeaveSection,
} from './CommunicationSections';
import { RolloverCard } from './RolloverCard';
import { halfStep, Section, useSaveSettings, whole } from './section';

export function SettingsPage() {
  const settings = useSettings();
  const [resetOpen, setResetOpen] = useState(false);
  const section = useSearchParams().get('section');

  // Deep link from the dashboard (e.g. ?section=carry-forward)
  useEffect(() => {
    if (section && settings.data)
      document.getElementById(`section-${section}`)?.scrollIntoView({ block: 'start' });
  }, [section, settings.data]);

  return (
    <>
      <PageHeader
        title="Settings"
        description="Business rules for the whole company. Every change is recorded in the audit log."
        actions={
          <Button variant="outline" className="h-11" onClick={() => setResetOpen(true)}>
            <RotateCcw /> Reset to defaults
          </Button>
        }
      />
      {settings.isPending ? (
        <div className="space-y-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : settings.isError ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertDescription>{errorMessage(settings.error)}</AlertDescription>
        </Alert>
      ) : (
        // key: remount sections with fresh values after a save or reset
        <div key={JSON.stringify(settings.data)} className="grid gap-5 lg:grid-cols-2">
          <WorkingWeek settings={settings.data} />
          <RequestsSection settings={settings.data} />
          <BalancesSection settings={settings.data} />
          <WfhSection settings={settings.data} />
          <div className="lg:col-span-2" id="section-carry-forward">
            <CarryForwardSection settings={settings.data} />
          </div>
          <div className="lg:col-span-2" id="section-routing">
            <RoutingSection settings={settings.data} />
          </div>
          <PresenceSection settings={settings.data} />
          <ThresholdsSection settings={settings.data} />
          <TimezoneSection settings={settings.data} />
          <div id="section-planned-leave">
            <PlannedLeaveSection settings={settings.data} />
          </div>
          <div id="section-email">
            <EmailStatusCard />
          </div>
          <div className="lg:col-span-2" id="section-notifications">
            <NotificationsSection settings={settings.data} />
          </div>
          <div className="lg:col-span-2" id="section-leave-types">
            <LeaveTypesSection carryTarget={settings.data.carryForwardTargetLeaveType} />
          </div>
        </div>
      )}
      <ResetDialog open={resetOpen} onClose={() => setResetOpen(false)} />
    </>
  );
}

function WorkingWeek({ settings }: { settings: Settings }) {
  const [days, setDays] = useState(new Set(settings.weekendDays));
  const save = useSaveSettings();
  const value = [...days].sort((a, b) => a - b);
  const dirty = JSON.stringify(value) !== JSON.stringify(settings.weekendDays);
  return (
    <Section
      title="Working week"
      description="Weekend days are greyed out and never counted as working days."
      dirty={dirty}
      saving={save.isPending}
      error={days.size >= 7 ? 'At least one working day is needed' : undefined}
      onSave={() => save.mutate({ weekendDays: value })}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink">Weekend days</legend>
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <label
              key={d}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-muted"
            >
              <Checkbox
                checked={days.has(d)}
                aria-label={WEEKDAYS_LONG[d]}
                onCheckedChange={(v) =>
                  setDays((s) => {
                    const next = new Set(s);
                    if (v === true) next.add(d);
                    else next.delete(d);
                    return next;
                  })
                }
              />
              <span className="text-sm text-ink" aria-hidden>
                {WEEKDAYS_LONG[d]}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </Section>
  );
}

function RequestsSection({ settings }: { settings: Settings }) {
  const [past, setPast] = useState(settings.allowPastDates);
  const [halfLeave, setHalfLeave] = useState(settings.allowHalfDay.leave);
  const [halfWfh, setHalfWfh] = useState(settings.allowHalfDay.wfh);
  const [edit, setEdit] = useState(settings.allowEditPendingRequest);
  const [compOff, setCompOff] = useState(settings.compOffEnabled);
  const save = useSaveSettings();
  const changes: Partial<Settings> = {};
  if (past !== settings.allowPastDates) changes.allowPastDates = past;
  if (halfLeave !== settings.allowHalfDay.leave || halfWfh !== settings.allowHalfDay.wfh) {
    changes.allowHalfDay = { leave: halfLeave, wfh: halfWfh };
  }
  if (edit !== settings.allowEditPendingRequest) changes.allowEditPendingRequest = edit;
  if (compOff !== settings.compOffEnabled) changes.compOffEnabled = compOff;
  return (
    <Section
      title="Requests"
      description="What employees can request."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      onSave={() => save.mutate(changes)}
    >
      <SwitchLine
        id="s-past"
        label="Allow past dates"
        hint="Past-dated requests go through normal approval."
        checked={past}
        onChange={setPast}
      />
      <SwitchLine
        id="s-half-leave"
        label="Half day for leave"
        hint="0.5 day, first or second half."
        checked={halfLeave}
        onChange={setHalfLeave}
      />
      <SwitchLine
        id="s-half-wfh"
        label="Half day for WFH"
        hint="0.5 day, first or second half."
        checked={halfWfh}
        onChange={setHalfWfh}
      />
      <SwitchLine
        id="s-edit"
        label="Edit pending requests"
        hint="Employees can change a request until it is decided."
        checked={edit}
        onChange={setEdit}
      />
      <SwitchLine
        id="s-comp-off"
        label="Compensatory off (Comp-off)"
        hint="Allow employees to claim leave credits for working on weekends or holidays."
        checked={compOff}
        onChange={setCompOff}
      />
    </Section>
  );
}

function BalancesSection({ settings }: { settings: Settings }) {
  const [enforce, setEnforce] = useState(settings.enforceLeaveBalance);
  const [negative, setNegative] = useState(String(settings.maxNegativeBalance));
  const [prorate, setProrate] = useState(settings.prorateNewJoinerBalances);
  const save = useSaveSettings();
  const n = halfStep(negative);
  const error = n === undefined ? 'Use 0-365 in steps of 0.5' : undefined;
  const changes: Partial<Settings> = {};
  if (enforce !== settings.enforceLeaveBalance) changes.enforceLeaveBalance = enforce;
  if (n !== undefined && n !== settings.maxNegativeBalance) changes.maxNegativeBalance = n;
  if (prorate !== settings.prorateNewJoinerBalances) changes.prorateNewJoinerBalances = prorate;
  return (
    <Section
      title="Balances"
      description="How strictly Sick and Casual balances are applied (Unpaid has none)."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      error={error}
      onSave={() => save.mutate(changes)}
    >
      <SwitchLine
        id="s-enforce"
        label="Enforce leave balance"
        hint="Off: over-balance requests are allowed with a warning and flagged."
        checked={enforce}
        onChange={setEnforce}
      />
      <SwitchLine
        id="s-prorate"
        label="Pro-rate new joiner balances"
        hint="Scale first-year Sick & Casual allocations based on joining date."
        checked={prorate}
        onChange={setProrate}
      />
      <Field
        id="s-negative"
        label="Allowed negative balance (days)"
        hint="How far below zero a balance may go when enforcement is on."
      >
        <Input
          id="s-negative"
          inputMode="decimal"
          className="h-11 max-w-32"
          value={negative}
          onChange={(e) => setNegative(e.target.value)}
          disabled={!enforce}
        />
      </Field>
    </Section>
  );
}

const WFH_MODES: { value: WfhLimitMode; label: string; hint: string }[] = [
  {
    value: 'WARN',
    label: 'Warn',
    hint: 'Over the limit is flagged for the employee and the approver, but still allowed.',
  },
  { value: 'BLOCK', label: 'Block', hint: 'Requests over the limit cannot be submitted.' },
  { value: 'OFF', label: 'Off', hint: 'No monthly check.' },
];

function WfhSection({ settings }: { settings: Settings }) {
  const [limit, setLimit] = useState(String(settings.wfhMonthlyLimit ?? 2));
  const [mode, setMode] = useState<WfhLimitMode>(settings.wfhLimitMode);
  const save = useSaveSettings();
  const n = whole(limit, 1, 31);
  const error = mode !== 'OFF' && n === undefined ? 'Use a whole number from 1 to 31' : undefined;
  const changes: Partial<Settings> = {};
  if (mode !== settings.wfhLimitMode) changes.wfhLimitMode = mode;
  if (n !== undefined && n !== settings.wfhMonthlyLimit) changes.wfhMonthlyLimit = n;
  return (
    <Section
      title="Work from home"
      description="WFH days per calendar month (half day = 0.5)."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      error={error}
      onSave={() => save.mutate(changes)}
    >
      <Field
        id="s-wfh-mode"
        label="When the limit is reached"
        hint={WFH_MODES.find((m) => m.value === mode)?.hint}
      >
        <Select value={mode} onValueChange={(v) => setMode(v as WfhLimitMode)}>
          <SelectTrigger
            id="s-wfh-mode"
            className="h-11 w-full max-w-xs"
            aria-describedby="s-wfh-mode-hint"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {WFH_MODES.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="s-wfh-limit" label="WFH days per month">
        <Input
          id="s-wfh-limit"
          inputMode="numeric"
          className="h-11 max-w-32"
          value={limit}
          disabled={mode === 'OFF'}
          onChange={(e) => setLimit(e.target.value)}
        />
      </Field>
    </Section>
  );
}

function CarryForwardSection({ settings }: { settings: Settings }) {
  const types = useLeaveTypes();
  const [max, setMax] = useState(String(settings.carryForwardMaxDays));
  const [min, setMin] = useState(String(settings.carryForwardMinDays));
  const [target, setTarget] = useState(settings.carryForwardTargetLeaveType);
  const save = useSaveSettings();
  const nMax = halfStep(max);
  const nMin = halfStep(min);
  const error =
    nMax === undefined || nMin === undefined
      ? 'Use 0-365 days in steps of 0.5'
      : nMin > nMax
        ? 'The minimum cannot be more than the maximum'
        : undefined;
  // The API checks min <= max against the stored value, so save in a safe order:
  // a larger maximum first, a smaller maximum after the minimum.
  const maxChanged = nMax !== undefined && nMax !== settings.carryForwardMaxDays;
  const minChanged = nMin !== undefined && nMin !== settings.carryForwardMinDays;
  const growing = nMax !== undefined && nMax > settings.carryForwardMaxDays;
  const changes: Partial<Settings> = {
    ...(maxChanged && growing ? { carryForwardMaxDays: nMax } : {}),
    ...(minChanged ? { carryForwardMinDays: nMin } : {}),
    ...(maxChanged && !growing ? { carryForwardMaxDays: nMax } : {}),
    ...(target !== settings.carryForwardTargetLeaveType
      ? { carryForwardTargetLeaveType: target }
      : {}),
  };
  return (
    <Section
      title="Carry forward"
      description="At year end, unused days of carry-forward types move to next year, clamped between the minimum and maximum. Days above the cap lapse."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      error={error}
      onSave={() => save.mutate(changes)}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="s-cf-max" label="Maximum days">
          <Input
            id="s-cf-max"
            inputMode="decimal"
            className="h-11"
            value={max}
            onChange={(e) => setMax(e.target.value)}
          />
        </Field>
        <Field id="s-cf-min" label="Minimum days">
          <Input
            id="s-cf-min"
            inputMode="decimal"
            className="h-11"
            value={min}
            onChange={(e) => setMin(e.target.value)}
          />
        </Field>
        <Field id="s-cf-target" label="Credited to">
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger id="s-cf-target" className="h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(types.data ?? [])
                .filter((t) => t.hasBalance)
                .map((t) => (
                  <SelectItem key={t.id} value={t.name}>
                    {t.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <RolloverCard />
    </Section>
  );
}

const GROUP_LABELS: Record<RequesterGroup, { label: string; hint: string }> = {
  EMPLOYEE: { label: 'Employees', hint: 'Everyone else' },
  LINKED_HR: { label: "HR staff's own leave", hint: 'Employee accounts linked from an HR account' },
  LINKED_ADMIN: {
    label: "Admins' own leave",
    hint: 'Employee accounts linked from an Admin account',
  },
};

function RoutingSection({ settings }: { settings: Settings }) {
  const roles = useQuery({
    queryKey: qk.roles,
    queryFn: async () => (await api.get<RoleView[]>('/roles')).data,
  });
  const [routing, setRouting] = useState<ApprovalRouting>(settings.approvalRouting);
  const [soleAdmin, setSoleAdmin] = useState(settings.allowSoleAdminSelfApproval);
  const save = useSaveSettings();
  const approvers = (roles.data ?? [])
    .filter((r) => r.permissions.includes('approvals.manage'))
    .map((r) => r.name);
  const changes: Partial<Settings> = {};
  if (JSON.stringify(routing) !== JSON.stringify(settings.approvalRouting))
    changes.approvalRouting = routing;
  if (soleAdmin !== settings.allowSoleAdminSelfApproval)
    changes.allowSoleAdminSelfApproval = soleAdmin;
  const empty = REQUESTER_GROUPS.find((g) => routing[g].length === 0);
  const error = empty ? `${GROUP_LABELS[empty].label} need at least one approver role` : undefined;

  const toggle = (group: RequesterGroup, role: string, on: boolean) =>
    setRouting((r) => ({
      ...r,
      [group]: on ? [...r[group], role] : r[group].filter((x) => x !== role),
    }));

  return (
    <Section
      title="Approval routing"
      description="Who may decide whose requests. Nobody decides a request from their own or their linked account."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      error={error}
      onSave={() => save.mutate(changes)}
    >
      {roles.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <caption className="sr-only">
              Approval routing: requester group to approver roles
            </caption>
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th scope="col" className="py-2 pr-3 text-left">
                  Requests from
                </th>
                {approvers.map((a) => (
                  <th key={a} scope="col" className="px-2 py-2 text-center">
                    {a}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {REQUESTER_GROUPS.map((g) => (
                <tr key={g}>
                  <th scope="row" className="py-2 pr-3 text-left font-medium text-ink">
                    {GROUP_LABELS[g].label}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {GROUP_LABELS[g].hint}
                    </span>
                  </th>
                  {approvers.map((a) => (
                    <td key={a} className="px-2 py-2 text-center">
                      <Checkbox
                        aria-label={`${a} can decide ${GROUP_LABELS[g].label}`}
                        checked={routing[g].includes(a)}
                        onCheckedChange={(v) => toggle(g, a, v === true)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SwitchLine
        id="s-sole-admin"
        label="Sole-Admin fallback"
        hint="When no other approver exists, an Admin may decide their own (linked) request. It is recorded as self-approved."
        checked={soleAdmin}
        onChange={setSoleAdmin}
      />
    </Section>
  );
}

function PresenceSection({ settings }: { settings: Settings }) {
  const [value, setValue] = useState(settings.employeePresenceVisibility);
  const save = useSaveSettings();
  return (
    <Section
      title="Presence visibility"
      description="Which dates employees can see colleagues' leave and WFH for. HR and Admin always see all dates; everyone sees their own."
      dirty={value !== settings.employeePresenceVisibility}
      saving={save.isPending}
      onSave={() => save.mutate({ employeePresenceVisibility: value })}
    >
      <Field id="s-visibility" label="Employees see colleagues">
        <Select
          value={value}
          onValueChange={(v) => setValue(v as Settings['employeePresenceVisibility'])}
        >
          <SelectTrigger id="s-visibility" className="h-11 w-full max-w-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="TODAY_ONLY">Today only</SelectItem>
            <SelectItem value="TODAY_AND_FUTURE">Today and future dates</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </Section>
  );
}

function ThresholdsSection({ settings }: { settings: Settings }) {
  const [days, setDays] = useState(String(settings.pendingAlertDays));
  const [pct, setPct] = useState(String(settings.hotspotThresholdPercent));
  const save = useSaveSettings();
  const nDays = whole(days, 0, 365);
  const nPct = whole(pct, 1, 100);
  const error =
    nDays === undefined
      ? 'Pending alert: a whole number of days (0-365)'
      : nPct === undefined
        ? 'Busy day: 1-100%'
        : undefined;
  const changes: Partial<Settings> = {};
  if (nDays !== undefined && nDays !== settings.pendingAlertDays) changes.pendingAlertDays = nDays;
  if (nPct !== undefined && nPct !== settings.hotspotThresholdPercent)
    changes.hotspotThresholdPercent = nPct;
  return (
    <Section
      title="Dashboard alerts"
      description="When the staff dashboard lists something under Needs attention."
      dirty={Object.keys(changes).length > 0}
      saving={save.isPending}
      error={error}
      onSave={() => save.mutate(changes)}
    >
      <Field id="s-pending-days" label="Pending longer than (days)">
        <Input
          id="s-pending-days"
          inputMode="numeric"
          className="h-11 max-w-32"
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </Field>
      <Field
        id="s-hotspot"
        label="Busy day: share of employees away (%)"
        hint="Checked for the next 14 days."
      >
        <Input
          id="s-hotspot"
          inputMode="numeric"
          className="h-11 max-w-32"
          value={pct}
          onChange={(e) => setPct(e.target.value)}
        />
      </Field>
    </Section>
  );
}

function TimezoneSection({ settings }: { settings: Settings }) {
  const [tz, setTz] = useState(settings.companyTimezone);
  const save = useSaveSettings();
  const zones =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return (
    <Section
      title="Company time zone"
      description='Decides what "today" is for presence, WFH months and past-date checks.'
      dirty={tz.trim() !== settings.companyTimezone}
      saving={save.isPending}
      error={tz.trim() === '' ? 'Time zone is required' : undefined}
      onSave={() => save.mutate({ companyTimezone: tz.trim() })}
    >
      <Field id="s-tz" label="Time zone" hint="IANA name, e.g. Asia/Kolkata">
        <Input
          id="s-tz"
          list="tz-list"
          className="h-11 max-w-xs"
          value={tz}
          onChange={(e) => setTz(e.target.value)}
        />
      </Field>
      <datalist id="tz-list">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
    </Section>
  );
}

function ResetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const reset = useMutation({
    mutationFn: async () => api.post('/settings/reset'),
    onSuccess: () => {
      toast.success('All settings reset to defaults');
      void queryClient.invalidateQueries({ queryKey: qk.settings });
      void queryClient.invalidateQueries({ queryKey: qk.calendarAll });
      void queryClient.invalidateQueries({ queryKey: qk.dashboard });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {open && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset all settings?</DialogTitle>
            <DialogDescription>
              Weekend days, request and balance rules, the WFH limit and mode, carry forward,
              approval routing, presence visibility, dashboard alerts and the time zone go back to
              the defaults. Leave types and past rollovers are not changed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button className="h-11" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {reset.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Reset
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
