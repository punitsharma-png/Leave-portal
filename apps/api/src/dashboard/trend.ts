/** Pure monthly absence totals for the staff trend chart. */
import { eachDate, isWorkingDay, toIsoDate, type WorkingDayRules } from '../common/dates';

export interface TrendRequest {
  type: 'LEAVE' | 'WFH';
  /** leave type name for LEAVE */
  leaveType: string | null;
  startDate: Date;
  endDate: Date;
  isHalfDay: boolean;
}

export interface TrendMonth {
  /** "YYYY-MM" */
  month: string;
  /** days per series (leave type names + "WFH"), half day = 0.5 */
  values: Record<string, number>;
}

/** "YYYY-MM" months from `from` to `to`, inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Approved requests split into calendar months by working day (a request may span months). */
export function monthlyTotals(
  requests: readonly TrendRequest[],
  rules: WorkingDayRules,
  months: readonly string[],
  series: readonly string[],
): TrendMonth[] {
  const empty = (): Record<string, number> => Object.fromEntries(series.map((s) => [s, 0]));
  const byMonth = new Map(months.map((m) => [m, empty()]));
  for (const r of requests) {
    const key = r.type === 'WFH' ? 'WFH' : (r.leaveType ?? 'Leave');
    for (const d of eachDate(r.startDate, r.endDate)) {
      if (!isWorkingDay(d, rules)) continue;
      const bucket = byMonth.get(toIsoDate(d).slice(0, 7));
      if (!bucket || !(key in bucket)) continue;
      bucket[key] = (bucket[key] ?? 0) + (r.isHalfDay ? 0.5 : 1);
    }
  }
  return months.map((month) => ({ month, values: byMonth.get(month) ?? empty() }));
}
