import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma, RequestStatus, RequestType } from '@prisma/client';
import { ApprovalRoutingService, groupUserWhere } from '../approvals/approval-routing.service';
import type { AuthUser } from '../auth/auth.types';
import { addDays, addWorkingDaysAt, todayInTimezone, toIsoDate } from '../common/dates';
import { TRACKED_USER } from '../common/tracked';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { PrismaService } from '../prisma/prisma.service';
import { RolloverService } from '../rollover/rollover.service';
import { SettingsService } from '../settings/settings.service';
import { PresenceCalculator, type PresencePerson } from './presence.calculator';
import { monthlyTotals, monthsBetween, type TrendMonth } from './trend';

/** A page in the web app plus its URL search params (every dashboard number links somewhere). */
export interface DashboardLink {
  path: string;
  query: Record<string, string>;
}

export interface TodayCounts {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  headcount: number;
  /** pending requests this viewer may decide */
  pendingApprovals: number;
  wfhToday: number;
  onLeaveToday: number;
  inOfficeToday: number;
  links: Record<'pendingApprovals' | 'wfhToday' | 'onLeaveToday' | 'inOfficeToday', DashboardLink>;
}

export type AttentionKind =
  | 'OLD_PENDING'
  | 'OLD_PENDING_MORE'
  | 'WFH_LIMIT'
  | 'OVER_BALANCE'
  | 'BUSY_DAY'
  | 'NO_HOLIDAYS'
  | 'MISSING_BALANCES'
  | 'LINKED_HR_PENDING'
  | 'ROLLOVER_PENDING'
  | 'CONFIG_CHANGES'
  | 'EMAIL_PROBLEM'
  | 'PLAN_AUTO_APPROVING'
  | 'PLAN_AUTO_SKIPPED';

export interface AttentionItem {
  kind: AttentionKind;
  severity: 'warning' | 'info';
  title: string;
  detail: string;
  link: DashboardLink;
}

export interface WhosOutDay {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  away: number;
  onLeave: number;
  wfh: number;
  link: DashboardLink;
}

export interface WhosOut {
  date: string;
  status: 'WORKING' | 'WEEKEND' | 'HOLIDAY';
  holiday: string | null;
  onLeave: PresencePerson[];
  wfh: PresencePerson[];
  next7: WhosOutDay[];
}

export interface Trend {
  from: string;
  to: string;
  /** stacked series in a fixed order: leave types, then WFH */
  series: string[];
  months: TrendMonth[];
}

export interface ActivityItem {
  id: string;
  at: string;
  action: string;
  /** null = the system (e.g. planned leave auto-approval) */
  actor: { id: string; name: string } | null;
  /** for request actions */
  request: {
    id: string;
    employee: string;
    type: RequestType;
    leaveType: string | null;
    startDate: string;
    endDate: string;
    isHalfDay: boolean;
    status: RequestStatus;
  } | null;
  /** short description for non-request actions (settings key, role name, year ...) */
  subject: string | null;
  link: DashboardLink;
}

const MAX_ATTENTION = 10;
const MAX_OLD_PENDING_ITEMS = 5;
const DAY_MS = 86_400_000;
const REQUEST_ACTIONS = [
  'request.submitted',
  'request.approved',
  'request.rejected',
  'request.cancelled',
  'request.reversed',
];
const PLAN_ACTIONS = [
  'plan.submitted',
  'plan.approved',
  'plan.auto_approved',
  'plan.rejected',
  'plan.cancelled',
  'plan.auto_approval_skipped',
];
/** Admin also sees configuration and balance activity. */
const ADMIN_ACTIONS = [
  'role.created',
  'role.updated',
  'role.deleted',
  'user.role_changed',
  'setting.updated',
  'settings.reset',
  'holiday.imported',
  'balance.adjusted',
  'balances.rollover',
];
const CONFIG_ACTIONS = [
  'role.created',
  'role.updated',
  'role.deleted',
  'user.role_changed',
  'setting.updated',
  'settings.reset',
];

const link = (path: string, query: Record<string, string> = {}): DashboardLink => ({ path, query });

/** The staff (HR / Admin) dashboard. Every endpoint requires dashboard.insights. */
@Injectable()
export class StaffDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly routing: ApprovalRoutingService,
    private readonly presence: PresenceCalculator,
    private readonly calendar: HolidayCalendarService,
    private readonly rollover: RolloverService,
  ) {}

  /** Admin-only parts of the dashboard follow the Admin-only settings permission. */
  private isAdminView(viewer: AuthUser): boolean {
    return viewer.permissions.includes('settings.manage');
  }

  private today(): Date {
    return todayInTimezone(this.settings.get('companyTimezone'));
  }

  /** Pending requests this viewer may decide, plus an optional extra filter. */
  private async decidablePending(
    viewer: AuthUser,
    extra: Prisma.RequestWhereInput = {},
  ): Promise<Prisma.RequestWhereInput | null> {
    const decidable = await this.routing.decidableRequestWhere(viewer);
    if (!decidable) return null;
    return { AND: [decidable.where, { status: 'PENDING', planId: null }, extra] };
  }

  /** Pending plans this viewer may decide (a plan counts as ONE pending approval). */
  private async decidablePendingPlans(
    viewer: AuthUser,
    extra: Prisma.LeavePlanWhereInput = {},
  ): Promise<Prisma.LeavePlanWhereInput | null> {
    const decidable = await this.routing.decidablePlanWhere(viewer);
    if (!decidable) return null;
    return { AND: [decidable.where, { status: 'PENDING' }, extra] };
  }

  async todayCounts(viewer: AuthUser): Promise<TodayCounts> {
    const today = this.today();
    const [{ days, headcount }, pendingWhere] = await Promise.all([
      this.presence.range(today, today),
      this.decidablePending(viewer),
    ]);
    const day = days[0];
    const planWhere = await this.decidablePendingPlans(viewer);
    const pending =
      (pendingWhere ? await this.prisma.request.count({ where: pendingWhere }) : 0) +
      (planWhere ? await this.prisma.leavePlan.count({ where: planWhere }) : 0);
    const date = toIsoDate(today);
    return {
      date,
      status: day?.status ?? 'WORKING',
      holiday: day?.holiday ?? null,
      headcount,
      pendingApprovals: pending,
      wfhToday: day?.wfh.length ?? 0,
      onLeaveToday: day?.onLeave.length ?? 0,
      inOfficeToday: day?.inOffice.length ?? 0,
      links: {
        pendingApprovals: link('/approvals', { status: 'PENDING' }),
        wfhToday: link('/presence', { date: 'today', status: 'WFH' }),
        onLeaveToday: link('/presence', { date: 'today', status: 'LEAVE' }),
        inOfficeToday: link('/presence', { date: 'today', status: 'IN_OFFICE' }),
      },
    };
  }

  /**
   * Failed emails in the last 24 hours (Admin only). An auth / delegation error means the Google
   * Workspace setup is broken, which matters more than a single bad address.
   */
  private async emailProblem(now: Date): Promise<AttentionItem | null> {
    const failed = await this.prisma.emailLog.findMany({
      where: { status: 'FAILED', queuedAt: { gte: new Date(now.getTime() - DAY_MS) } },
      select: { lastError: true },
    });
    if (failed.length === 0) return null;
    const setup = failed.some((f) =>
      /HTTP 40[13]|unauthorized_client|invalid_grant|delegation/i.test(f.lastError ?? ''),
    );
    return {
      kind: 'EMAIL_PROBLEM',
      severity: 'warning',
      title: setup
        ? 'Email setup problem'
        : `${failed.length} email${failed.length === 1 ? '' : 's'} failed in the last 24 hours`,
      detail: setup
        ? 'Google rejected the service account or delegation: emails are not being sent'
        : 'Open the email log to see why and retry',
      link: link('/admin/email', { status: 'FAILED' }),
    };
  }

  private async planAttention(viewer: AuthUser, now: Date): Promise<AttentionItem[]> {
    const items: AttentionItem[] = [];
    const today = this.today();
    const rules = await this.calendar.rulesFor(today, addDays(today, 14));
    // "Within one working day": before the same time on the next working day.
    const tz = this.settings.get('companyTimezone');
    const horizon = addWorkingDaysAt(now, 1, rules, tz);
    const soonWhere = await this.decidablePendingPlans(viewer, {
      autoApproveAt: { not: null, lte: horizon },
      autoApproveSkippedReason: null,
    });
    const soon = soonWhere ? await this.prisma.leavePlan.count({ where: soonWhere }) : 0;
    if (soon > 0 && this.settings.get('plannedLeaveAutoApproveEnabled')) {
      items.push({
        kind: 'PLAN_AUTO_APPROVING',
        severity: 'warning',
        title: `${soon} plan${soon === 1 ? '' : 's'} auto-approving within 1 working day`,
        detail: 'Decide them now, or they are approved automatically',
        link: link('/approvals', { status: 'PENDING', type: 'PLAN' }),
      });
    }
    const skippedWhere = await this.decidablePendingPlans(viewer, {
      autoApproveSkippedReason: { not: null },
    });
    const skipped = skippedWhere ? await this.prisma.leavePlan.count({ where: skippedWhere }) : 0;
    if (skipped > 0) {
      items.push({
        kind: 'PLAN_AUTO_SKIPPED',
        severity: 'warning',
        title: `${skipped} plan${skipped === 1 ? '' : 's'}: auto-approval skipped, needs review`,
        detail: 'The balance or dates no longer allowed an automatic approval',
        link: link('/approvals', { status: 'PENDING', type: 'PLAN' }),
      });
    }
    return items;
  }

  async attention(viewer: AuthUser): Promise<AttentionItem[]> {
    const items: AttentionItem[] = [];
    const now = new Date();
    const today = this.today();
    const year = today.getUTCFullYear();
    const alertDays = this.settings.get('pendingAlertDays');
    const admin = this.isAdminView(viewer);

    // 1. Pending longer than pendingAlertDays, oldest first
    const oldWhere = await this.decidablePending(viewer, {
      createdAt: { lt: new Date(now.getTime() - alertDays * DAY_MS) },
    });
    if (oldWhere) {
      const old = await this.prisma.request.findMany({
        where: oldWhere,
        orderBy: { createdAt: 'asc' },
        include: { user: { select: { name: true } }, leaveType: { select: { name: true } } },
      });
      for (const r of old.slice(0, MAX_OLD_PENDING_ITEMS)) {
        const waited = Math.floor((now.getTime() - r.createdAt.getTime()) / DAY_MS);
        items.push({
          kind: 'OLD_PENDING',
          severity: 'warning',
          title: `${r.user.name}: ${describe(r.type, r.leaveType?.name ?? null, r.isHalfDay)} pending ${waited} day${waited === 1 ? '' : 's'}`,
          detail: `${range(r.startDate, r.endDate)} · submitted ${toIsoDate(r.createdAt)}`,
          link: link('/approvals', { status: 'PENDING', id: r.id }),
        });
      }
      if (old.length > MAX_OLD_PENDING_ITEMS) {
        const more = old.length - MAX_OLD_PENDING_ITEMS;
        items.push({
          kind: 'OLD_PENDING_MORE',
          severity: 'warning',
          title: `${more} more request${more === 1 ? '' : 's'} pending over ${alertDays} days`,
          detail: 'Oldest first',
          link: link('/approvals', { status: 'PENDING', flag: 'OLD_PENDING' }),
        });
      }
    }

    // 2. WFH over the monthly limit, 3. over balance
    for (const [kind, extra, title, flag] of [
      [
        'WFH_LIMIT',
        { type: 'WFH', exceedsWfhLimit: true },
        'over the monthly WFH limit',
        'WFH_LIMIT',
      ],
      ['OVER_BALANCE', { overBalance: true }, 'over the leave balance', 'OVER_BALANCE'],
    ] as const) {
      const where = await this.decidablePending(viewer, extra);
      const n = where ? await this.prisma.request.count({ where }) : 0;
      if (n > 0) {
        items.push({
          kind,
          severity: 'warning',
          title: `${n} pending request${n === 1 ? '' : 's'} ${title}`,
          detail:
            kind === 'WFH_LIMIT' ? 'Allowed, but check before approving' : 'Marked over balance',
          link: link('/approvals', { status: 'PENDING', flag }),
        });
      }
    }

    // 3b. Planned leave: auto-approving within one working day, or auto-approval skipped
    for (const item of await this.planAttention(viewer, now)) items.push(item);

    // 4. Busy days in the next 14 days
    const threshold = this.settings.get('hotspotThresholdPercent');
    const { days, headcount } = await this.presence.range(today, addDays(today, 13));
    if (headcount > 0) {
      for (const d of days) {
        if (d.status !== 'WORKING') continue;
        const away = d.onLeave.length + d.wfh.length;
        const pct = Math.round((away / headcount) * 100);
        if (away > 0 && pct >= threshold) {
          items.push({
            kind: 'BUSY_DAY',
            severity: 'info',
            title: `Busy day ${d.date}: ${away} of ${headcount} away (${pct}%)`,
            detail: `${d.onLeave.length} on leave, ${d.wfh.length} WFH · threshold ${threshold}%`,
            link: link('/presence', { date: d.date }),
          });
        }
      }
    }

    // 5. Setup warnings
    const holidays = await this.prisma.holiday.count({ where: { year } });
    if (holidays === 0) {
      items.push({
        kind: 'NO_HOLIDAYS',
        severity: 'warning',
        title: `No holiday calendar for ${year}`,
        detail: 'Upload the holidays so working days are counted correctly',
        link: link('/holidays', { year: String(year) }),
      });
    }
    if (viewer.permissions.includes('balances.manage')) {
      const missing = await this.prisma.user.count({
        where: { ...TRACKED_USER, balances: { none: { year } } },
      });
      if (missing > 0) {
        items.push({
          kind: 'MISSING_BALANCES',
          severity: 'warning',
          title: `${missing} employee${missing === 1 ? '' : 's'} without ${year} balances`,
          detail: 'Open the Balances panel to create them',
          link: link('/admin/users', { status: 'active' }),
        });
      }
    }

    // 6. Admin only
    if (admin) {
      const linkedWhere = await this.decidablePending(viewer, {
        user: groupUserWhere('LINKED_HR'),
      });
      const linked = linkedWhere ? await this.prisma.request.count({ where: linkedWhere }) : 0;
      if (linked > 0) {
        items.push({
          kind: 'LINKED_HR_PENDING',
          severity: 'warning',
          title: `${linked} request${linked === 1 ? '' : 's'} from HR staff waiting for Admin`,
          detail: "HR's own leave and WFH is decided by Admin only",
          link: link('/approvals', { status: 'PENDING', flag: 'LINKED_HR' }),
        });
      }
      const emailProblem = await this.emailProblem(now);
      if (emailProblem) items.push(emailProblem);
      if (!(await this.rollover.marker(year - 1))) {
        items.push({
          kind: 'ROLLOVER_PENDING',
          severity: 'warning',
          title: `Year-end rollover for ${year - 1} not run`,
          detail: `${year} balances have no carried-forward days yet`,
          link: link('/admin/settings', { section: 'carry-forward' }),
        });
      }
      const changes = await this.prisma.auditLog.count({
        where: {
          action: { in: CONFIG_ACTIONS },
          createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
        },
      });
      if (changes > 0) {
        items.push({
          kind: 'CONFIG_CHANGES',
          severity: 'info',
          title: `${changes} role or settings change${changes === 1 ? '' : 's'} in the last 7 days`,
          detail: 'See the activity feed for details',
          link: link('/admin/settings'),
        });
      }
    }
    return items.slice(0, MAX_ATTENTION);
  }

  async whosOut(): Promise<WhosOut> {
    const today = this.today();
    const { days } = await this.presence.range(today, addDays(today, 7));
    const [first, ...rest] = days;
    return {
      date: first?.date ?? toIsoDate(today),
      status: first?.status ?? 'WORKING',
      holiday: first?.holiday ?? null,
      onLeave: first?.onLeave ?? [],
      wfh: first?.wfh ?? [],
      next7: rest.map((d) => ({
        date: d.date,
        status: d.status,
        holiday: d.holiday,
        away: d.onLeave.length + d.wfh.length,
        onLeave: d.onLeave.length,
        wfh: d.wfh.length,
        link: link('/presence', { date: d.date }),
      })),
    };
  }

  /** Approved absence per month (stacked by leave type + WFH), default the last 6 months. */
  async trend(fromMonth?: string, toMonth?: string): Promise<Trend> {
    const today = this.today();
    const current = toIsoDate(today).slice(0, 7);
    const to = toMonth ?? current;
    const from =
      fromMonth ??
      toIsoDate(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 5, 1))).slice(0, 7);
    if (from > to) throw new BadRequestException('"from" must be on or before "to"');
    const months = monthsBetween(from, to);
    if (months.length > 24) throw new BadRequestException('Choose at most 24 months');

    const start = new Date(`${from}-01T00:00:00Z`);
    const [ty, tm] = to.split('-').map(Number) as [number, number];
    const end = addDays(new Date(Date.UTC(ty, tm, 1)), -1);
    const [types, requests, rules] = await Promise.all([
      this.prisma.leaveType.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.request.findMany({
        where: { status: 'APPROVED', startDate: { lte: end }, endDate: { gte: start } },
        select: {
          type: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          leaveType: { select: { name: true } },
        },
      }),
      this.calendar.rulesFor(start, end),
    ]);
    const used = new Set(requests.map((r) => r.leaveType?.name).filter(Boolean));
    const series = [
      ...types.filter((t) => t.isActive || used.has(t.name)).map((t) => t.name),
      'WFH',
    ];
    return {
      from,
      to,
      series,
      months: monthlyTotals(
        requests.map((r) => ({ ...r, leaveType: r.leaveType?.name ?? null })),
        rules,
        months,
        series,
      ),
    };
  }

  /** Last 20 entries from the audit log: request activity; Admin also sees configuration. */
  async activity(viewer: AuthUser, limit = 20): Promise<ActivityItem[]> {
    const admin = this.isAdminView(viewer);
    const actions = [...REQUEST_ACTIONS, ...PLAN_ACTIONS, ...(admin ? ADMIN_ACTIONS : [])];
    const logs = await this.prisma.auditLog.findMany({
      where: { action: { in: actions } },
      orderBy: { createdAt: 'desc' },
      take: limit * 5,
      include: { actor: { select: { id: true, name: true } } },
    });
    const requestIds = [
      ...new Set(
        logs
          .filter((l) => l.entityType === 'Request' && l.entityId)
          .map((l) => l.entityId as string),
      ),
    ];
    const decidable = await this.routing.decidableRequestWhere(viewer);
    const requests = decidable
      ? await this.prisma.request.findMany({
          where: { AND: [{ id: { in: requestIds } }, decidable.where] },
          include: { user: { select: { name: true } }, leaveType: { select: { name: true } } },
        })
      : [];
    const byId = new Map(requests.map((r) => [r.id, r]));
    const planIds = [
      ...new Set(
        logs
          .filter((l) => l.entityType === 'LeavePlan' && l.entityId)
          .map((l) => l.entityId as string),
      ),
    ];
    const decidablePlans = await this.routing.decidablePlanWhere(viewer);
    const plans = decidablePlans
      ? await this.prisma.leavePlan.findMany({
          where: { AND: [{ id: { in: planIds } }, decidablePlans.where] },
          include: { user: { select: { name: true } } },
        })
      : [];
    const plansById = new Map(plans.map((p) => [p.id, p]));

    const out: ActivityItem[] = [];
    for (const l of logs) {
      if (out.length >= limit) break;
      const base = { id: l.id, at: l.createdAt.toISOString(), action: l.action, actor: l.actor };
      if (l.entityType === 'Request') {
        const r = l.entityId ? byId.get(l.entityId) : undefined;
        if (!r) continue; // not a request this viewer may see (e.g. routed to someone else)
        out.push({
          ...base,
          request: {
            id: r.id,
            employee: r.user.name,
            type: r.type,
            leaveType: r.leaveType?.name ?? null,
            startDate: toIsoDate(r.startDate),
            endDate: toIsoDate(r.endDate),
            isHalfDay: r.isHalfDay,
            status: r.status,
          },
          subject: null,
          link: link('/approvals', { status: r.status, id: r.id }),
        });
        continue;
      }
      if (l.entityType === 'LeavePlan') {
        const p = l.entityId ? plansById.get(l.entityId) : undefined;
        if (!p) continue; // not a plan this viewer may see
        out.push({
          ...base,
          request: null,
          subject: `${p.user.name}'s planned leave, ${range(p.startDate, p.endDate)}`,
          link: link('/approvals', { status: p.status, type: 'PLAN', plan: p.id }),
        });
        continue;
      }
      if (PLAN_ACTIONS.includes(l.action)) continue;
      out.push({ ...base, request: null, ...adminSubject(l.action, l.entityId, l.metadata) });
    }
    return out;
  }
}

function adminSubject(
  action: string,
  entityId: string | null,
  metadata: Prisma.JsonValue,
): { subject: string | null; link: DashboardLink } {
  const meta = (metadata ?? {}) as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  if (action.startsWith('role.') || action === 'user.role_changed') {
    const subject =
      action === 'user.role_changed'
        ? `${str(meta.from) ?? '?'} → ${str(meta.to) ?? '?'}`
        : (str((meta.to as Record<string, unknown> | undefined)?.name) ?? str(meta.name));
    return { subject, link: link('/admin/roles') };
  }
  if (action === 'setting.updated') return { subject: entityId, link: link('/admin/settings') };
  if (action === 'settings.reset')
    return { subject: 'all settings', link: link('/admin/settings') };
  if (action === 'holiday.imported') {
    const year = typeof meta.year === 'number' ? String(meta.year) : null;
    return { subject: year, link: link('/holidays', year ? { year } : {}) };
  }
  if (action === 'balance.adjusted') {
    const delta = typeof meta.delta === 'number' ? meta.delta : null;
    return {
      subject:
        delta === null
          ? null
          : `${delta > 0 ? '+' : ''}${delta} day${Math.abs(delta) === 1 ? '' : 's'}`,
      link: link('/admin/users'),
    };
  }
  if (action === 'balances.rollover') {
    return { subject: entityId, link: link('/admin/settings', { section: 'carry-forward' }) };
  }
  return { subject: entityId, link: link('/dashboard') };
}

function describe(type: RequestType, leaveType: string | null, isHalfDay: boolean): string {
  const what = type === 'WFH' ? 'WFH' : `${leaveType ?? ''} leave`.trim();
  return isHalfDay ? `half-day ${what}` : what;
}

function range(start: Date, end: Date): string {
  const s = toIsoDate(start);
  const e = toIsoDate(end);
  return s === e ? s : `${s} to ${e}`;
}
