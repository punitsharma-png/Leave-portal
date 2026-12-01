/**
 * Pure WFH monthly-limit rules (no database access), shared by the request rules, the stored
 * `exceedsWfhLimit` flag and the approver card so they always agree.
 *
 * A request is measured against the user's APPROVED + PENDING WFH submitted before it, per
 * calendar month (half day = 0.5). For a new request that is every other active WFH request;
 * when an earlier one is cancelled, rejected or reversed, later ones are rechecked.
 */
import { eachDate, isWorkingDay, toIsoDate, type WorkingDayRules } from '../common/dates';
import type { SettingsShape } from '../settings/settings.defaults';

export interface WfhSpan {
  startDate: Date;
  endDate: Date;
  isHalfDay: boolean;
}

export interface WfhItem extends WfhSpan {
  id: string;
  createdAt: Date;
}

export interface WfhMonthUsage {
  /** "YYYY-MM" */
  month: string;
  /** WFH days already approved or pending in that month (submitted before this request) */
  taken: number;
  /** the dates behind `taken` */
  takenDates: { date: string; isHalfDay: boolean }[];
  /** this request's WFH days in that month */
  requested: number;
  total: number;
  limit: number;
  exceeds: boolean;
}

/** The limit in force, or null when the check is off (mode OFF or no limit). */
export function activeWfhLimit(
  settings: Pick<SettingsShape, 'wfhMonthlyLimit' | 'wfhLimitMode'>,
): number | null {
  if (settings.wfhLimitMode === 'OFF') return null;
  return settings.wfhMonthlyLimit;
}

/** Working WFH days per month ("YYYY-MM"). */
export function wfhDaysByMonth(span: WfhSpan, rules: WorkingDayRules): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of eachDate(span.startDate, span.endDate)) {
    if (!isWorkingDay(d, rules)) continue;
    const month = toIsoDate(d).slice(0, 7);
    out.set(month, (out.get(month) ?? 0) + (span.isHalfDay ? 0.5 : 1));
  }
  return out;
}

/** Usage for each month `target` touches, counting `earlier` requests in those months. */
export function wfhUsage(
  target: WfhSpan,
  earlier: readonly WfhSpan[],
  rules: WorkingDayRules,
  limit: number,
): WfhMonthUsage[] {
  const mine = wfhDaysByMonth(target, rules);
  return [...mine.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, requested]) => {
      let taken = 0;
      const takenDates: WfhMonthUsage['takenDates'] = [];
      for (const o of earlier) {
        for (const d of eachDate(o.startDate, o.endDate)) {
          const iso = toIsoDate(d);
          if (iso.slice(0, 7) !== month || !isWorkingDay(d, rules)) continue;
          taken += o.isHalfDay ? 0.5 : 1;
          takenDates.push({ date: iso, isHalfDay: o.isHalfDay });
        }
      }
      takenDates.sort((a, b) => a.date.localeCompare(b.date));
      const total = taken + requested;
      return { month, taken, takenDates, requested, total, limit, exceeds: total > limit };
    });
}

/**
 * Flags for a user's active WFH requests in submission order: each request is measured against
 * the ones submitted before it. `limit` null -> nothing is flagged.
 */
export function computeWfhFlags(
  items: readonly WfhItem[],
  rules: WorkingDayRules,
  limit: number | null,
): Map<string, boolean> {
  const sorted = [...items].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
  const flags = new Map<string, boolean>();
  sorted.forEach((item, i) => {
    flags.set(
      item.id,
      limit !== null && wfhUsage(item, sorted.slice(0, i), rules, limit).some((u) => u.exceeds),
    );
  });
  return flags;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "2026-12" -> "December" (with the year when it is not `currentYear`). */
export function monthLabel(month: string, currentYear: number): string {
  const [y, m] = month.split('-').map(Number);
  const name = MONTHS[(m ?? 1) - 1] ?? month;
  return y === currentYear ? name : `${name} ${y}`;
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}

const days = (n: number): string => `${n} WFH day${n === 1 ? '' : 's'}`;

/** Employee-facing sentence for one month over the limit. */
export function wfhLimitMessage(u: WfhMonthUsage, currentYear: number, blocked: boolean): string {
  const month = monthLabel(u.month, currentYear);
  const head =
    u.taken > 0
      ? `You already have ${days(u.taken)} in ${month}.`
      : `This request has ${days(u.requested)} in ${month}.`;
  const middle =
    u.taken > 0 && u.requested === 1 && Number.isInteger(u.taken)
      ? ` This request is your ${ordinal(u.taken + 1)} (limit ${u.limit}).`
      : ` This request brings it to ${u.total} (limit ${u.limit}).`;
  const tail = blocked
    ? ' The monthly WFH limit is enforced, so it cannot be submitted.'
    : ' You can still submit it.';
  return head + middle + tail;
}
