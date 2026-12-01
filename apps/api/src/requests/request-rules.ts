/**
 * Pure business rules for a leave / WFH request. No database access: the service loads the
 * context, this decides. Kept pure so every rule is unit-tested in isolation.
 */
import type { HalfDaySession, RequestType } from '@prisma/client';
import {
  addDays,
  eachDate,
  isWorkingDay,
  toIsoDate,
  workingDaysByYear,
  type WorkingDayRules,
} from '../common/dates';
import type { SettingsShape } from '../settings/settings.defaults';
import { activeWfhLimit, type WfhMonthUsage, wfhLimitMessage, wfhUsage } from './wfh-limit';

export const MAX_RANGE_DAYS = 366;

export type IssueCode =
  | 'INVALID_RANGE'
  | 'RANGE_TOO_LONG'
  | 'LEAVE_TYPE_REQUIRED'
  | 'LEAVE_TYPE_INACTIVE'
  | 'LEAVE_TYPE_NOT_ALLOWED'
  | 'HALF_DAY_RANGE'
  | 'HALF_DAY_SESSION'
  | 'HALF_DAY_DISABLED'
  | 'NO_WORKING_DAYS'
  | 'PAST_DATE'
  | 'OVERLAP'
  | 'INSUFFICIENT_BALANCE'
  | 'NEGATIVE_BALANCE'
  | 'WFH_LIMIT';

export interface Issue {
  code: IssueCode;
  severity: 'error' | 'warning' | 'info';
  message: string;
  /** an error HR/Admin may override with a reason */
  overridable: boolean;
}

export interface RequestDraft {
  type: RequestType;
  leaveTypeId: number | null;
  startDate: Date;
  endDate: Date;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
}

export interface ExistingRequest {
  id: string;
  type: RequestType;
  status: 'PENDING' | 'APPROVED';
  /** submission time: the WFH limit counts requests submitted before the one being checked */
  createdAt: Date;
  startDate: Date;
  endDate: Date;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
}

export interface BalanceSnapshot {
  allocated: number;
  carriedForward: number;
  used: number;
  pending: number;
}

export interface EvaluationContext {
  today: Date;
  settings: Pick<
    SettingsShape,
    | 'allowPastDates'
    | 'enforceLeaveBalance'
    | 'maxNegativeBalance'
    | 'wfhMonthlyLimit'
    | 'wfhLimitMode'
    | 'allowHalfDay'
  >;
  /** must cover at least the calendar months the draft touches */
  rules: WorkingDayRules;
  /** hasBalance false (e.g. Unpaid): no quota, the balance is never checked or touched */
  leaveType: {
    id: number;
    name: string;
    isActive: boolean;
    defaultDays: number;
    hasBalance: boolean;
    isPaid: boolean;
  } | null;
  /** balances of the draft's leave type by year, WITHOUT this request's own pending (when editing) */
  balances: ReadonlyMap<number, BalanceSnapshot>;
  /** the user's other PENDING/APPROVED requests (never the one being edited) */
  others: ExistingRequest[];
  /** when editing: the edited request's submission time (null for a new request) */
  draftCreatedAt: Date | null;
}

export interface BalanceLine {
  year: number;
  allocated: number;
  remaining: number;
  requested: number;
  after: number;
}

export interface Evaluation {
  totalDays: number;
  byYear: Map<number, number>;
  isPast: boolean;
  balance: BalanceLine[];
  overBalance: boolean;
  conflicts: ExistingRequest[];
  issues: Issue[];
  /** WFH: usage per month the request touches (empty when the limit is off or for leave) */
  wfhLimit: WfhMonthUsage[];
  /** WFH: over wfhMonthlyLimit in at least one month */
  exceedsWfhLimit: boolean;
}

const DAY_MS = 86_400_000;
const fmt = (d: Date): string => toIsoDate(d);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const sessionLabel = (s: HalfDaySession | null): string => (s === 'SECOND_HALF' ? 'PM' : 'AM');

export function evaluateRequest(draft: RequestDraft, ctx: EvaluationContext): Evaluation {
  const result: Evaluation = {
    totalDays: 0,
    byYear: new Map(),
    isPast: false,
    balance: [],
    overBalance: false,
    conflicts: [],
    issues: [],
    wfhLimit: [],
    exceedsWfhLimit: false,
  };
  const add = (issue: Issue): void => {
    result.issues.push(issue);
  };
  const error = (code: IssueCode, message: string, overridable = false): void =>
    add({ code, severity: 'error', message, overridable });

  // 1. Range sanity
  if (draft.endDate.getTime() < draft.startDate.getTime()) {
    error('INVALID_RANGE', 'End date must be on or after the start date');
    return result;
  }
  const spanDays = (draft.endDate.getTime() - draft.startDate.getTime()) / DAY_MS + 1;
  if (spanDays > MAX_RANGE_DAYS) {
    error('RANGE_TOO_LONG', `A single request can cover at most ${MAX_RANGE_DAYS} days`);
    return result;
  }

  // 2. Leave type
  if (draft.type === 'LEAVE') {
    if (draft.leaveTypeId === null || ctx.leaveType === null) {
      error('LEAVE_TYPE_REQUIRED', 'Choose a leave type');
    } else if (!ctx.leaveType.isActive) {
      error('LEAVE_TYPE_INACTIVE', `${ctx.leaveType.name} leave is no longer available`);
    }
  } else if (draft.leaveTypeId !== null) {
    error('LEAVE_TYPE_NOT_ALLOWED', 'WFH requests do not have a leave type');
  }

  // 3. Half day
  const singleDate = draft.startDate.getTime() === draft.endDate.getTime();
  if (draft.isHalfDay) {
    if (!singleDate) error('HALF_DAY_RANGE', 'A half day must be a single date');
    if (draft.halfDaySession === null)
      error('HALF_DAY_SESSION', 'Choose first half or second half');
    const allowed =
      draft.type === 'LEAVE' ? ctx.settings.allowHalfDay.leave : ctx.settings.allowHalfDay.wfh;
    if (!allowed) {
      error(
        'HALF_DAY_DISABLED',
        `Half day is not available for ${draft.type === 'LEAVE' ? 'leave' : 'WFH'}`,
      );
    }
  }

  // 4. Working days (half day counts 0.5)
  const halfDay = draft.isHalfDay && singleDate;
  result.byYear = workingDaysByYear(draft.startDate, draft.endDate, ctx.rules, halfDay);
  result.totalDays = sumValues(result.byYear);
  if (result.totalDays === 0) {
    error(
      'NO_WORKING_DAYS',
      singleDate
        ? 'This date is a weekend or company holiday'
        : 'There are no working days in this range (only weekends and holidays)',
    );
  }

  // 5. Past dates (allowed by default, just flagged)
  result.isPast = draft.startDate.getTime() < ctx.today.getTime();
  if (result.isPast) {
    if (ctx.settings.allowPastDates) {
      add({
        code: 'PAST_DATE',
        severity: 'info',
        message: 'This date is in the past',
        overridable: false,
      });
    } else {
      error('PAST_DATE', 'Requests for past dates are not allowed', true);
    }
  }

  // 6. Overlap with the user's own pending / approved requests
  result.conflicts = ctx.others.filter((o) => conflicts(draft, o, ctx.rules));
  if (result.conflicts.length > 0) {
    const list = result.conflicts
      .map((c) => {
        const label = c.type === 'WFH' ? 'WFH' : 'leave';
        const range =
          fmt(c.startDate) === fmt(c.endDate)
            ? fmt(c.startDate)
            : `${fmt(c.startDate)} to ${fmt(c.endDate)}`;
        const half = c.isHalfDay ? ` (${sessionLabel(c.halfDaySession)})` : '';
        return `${c.status.toLowerCase()} ${label} on ${range}${half}`;
      })
      .join('; ');
    error('OVERLAP', `You already have a request on these dates: ${list}`, true);
  }

  // 7. Balance (leave types with a balance only; Unpaid never touches balances)
  if (
    draft.type === 'LEAVE' &&
    ctx.leaveType &&
    ctx.leaveType.isActive &&
    ctx.leaveType.hasBalance &&
    result.totalDays > 0
  ) {
    let shortfall = false;
    let usesNegative = false;
    for (const [year, requested] of [...result.byYear.entries()].sort(([a], [b]) => a - b)) {
      const snap = ctx.balances.get(year) ?? {
        allocated: ctx.leaveType.defaultDays,
        carriedForward: 0,
        used: 0,
        pending: 0,
      };
      const remaining = snap.allocated + snap.carriedForward - snap.used - snap.pending;
      const after = remaining - requested;
      result.balance.push({ year, allocated: snap.allocated, remaining, requested, after });
      if (after < 0) {
        result.overBalance = true;
        if (remaining + ctx.settings.maxNegativeBalance < requested) shortfall = true;
        else usesNegative = true;
      }
    }
    const name = ctx.leaveType.name;
    const detail = result.balance
      .filter((b) => b.after < 0)
      .map(
        (b) =>
          `${b.year}: ${plural(b.remaining, 'day')} left, ${plural(b.requested, 'day')} requested`,
      )
      .join('; ');
    if (!ctx.settings.enforceLeaveBalance) {
      if (result.overBalance) {
        add({
          code: 'INSUFFICIENT_BALANCE',
          severity: 'warning',
          message: `Not enough ${name} leave (${detail}). The request can still be submitted and will be marked over balance.`,
          overridable: false,
        });
      }
    } else if (shortfall) {
      error('INSUFFICIENT_BALANCE', `Not enough ${name} leave (${detail})`, true);
    } else if (usesNegative) {
      add({
        code: 'NEGATIVE_BALANCE',
        severity: 'warning',
        message: `This takes your ${name} balance below zero (${detail}), within the allowed limit.`,
        overridable: false,
      });
    }
  }

  // 8. WFH monthly limit, per calendar month: WARN (flag, still allowed), BLOCK, or OFF
  const limit = activeWfhLimit(ctx.settings);
  if (draft.type === 'WFH' && limit !== null && result.totalDays > 0) {
    const earlier = ctx.others.filter(
      (o) =>
        o.type === 'WFH' &&
        (ctx.draftCreatedAt === null || o.createdAt.getTime() < ctx.draftCreatedAt.getTime()),
    );
    result.wfhLimit = wfhUsage({ ...draft, isHalfDay: halfDay }, earlier, ctx.rules, limit);
    result.exceedsWfhLimit = result.wfhLimit.some((u) => u.exceeds);
    const blocked = ctx.settings.wfhLimitMode === 'BLOCK';
    for (const u of result.wfhLimit.filter((x) => x.exceeds)) {
      const message = wfhLimitMessage(u, ctx.today.getUTCFullYear(), blocked);
      if (blocked) error('WFH_LIMIT', message);
      else add({ code: 'WFH_LIMIT', severity: 'warning', message, overridable: false });
    }
  }

  return result;
}

/** True when two requests share at least one working day (two half days in different sessions do not clash). */
export function conflicts(
  a: Pick<RequestDraft, 'startDate' | 'endDate' | 'isHalfDay' | 'halfDaySession'>,
  b: Pick<ExistingRequest, 'startDate' | 'endDate' | 'isHalfDay' | 'halfDaySession'>,
  rules: WorkingDayRules,
): boolean {
  const start = Math.max(a.startDate.getTime(), b.startDate.getTime());
  const end = Math.min(a.endDate.getTime(), b.endDate.getTime());
  if (start > end) return false;
  if (
    a.isHalfDay &&
    b.isHalfDay &&
    a.halfDaySession !== null &&
    b.halfDaySession !== null &&
    a.halfDaySession !== b.halfDaySession
  ) {
    return false;
  }
  return eachDate(new Date(start), new Date(end)).some((d) => isWorkingDay(d, rules));
}

function sumValues(map: ReadonlyMap<number, number>): number {
  let total = 0;
  for (const v of map.values()) total += v;
  return total;
}

export function blockingErrors(issues: Issue[]): Issue[] {
  return issues.filter((i) => i.severity === 'error');
}

/** First and last day of the calendar months covering [start, end] (used to size the context). */
export function monthWindow(start: Date, end: Date): { from: Date; to: Date } {
  const from = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  const to = addDays(new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 1)), -1);
  return { from, to };
}
