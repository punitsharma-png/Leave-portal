import { workingDaysByYear, type WorkingDayRules } from '../common/dates';

interface StoredRequest {
  startDate: Date;
  endDate: Date;
  isHalfDay: boolean;
  totalDays: number;
}

/**
 * Splits a stored request's day count by year, for moving balances on approve / cancel / edit.
 * The stored `totalDays` is the source of truth (approved requests keep their original count even
 * if holidays change later). A single-year request uses it as-is; a cross-year request is split
 * with the current calendar and any difference is absorbed by the last year, so the total moved
 * always equals what was originally booked.
 */
export function storedDaysByYear(
  request: StoredRequest,
  rules: WorkingDayRules,
): Map<number, number> {
  const startYear = request.startDate.getUTCFullYear();
  const endYear = request.endDate.getUTCFullYear();
  if (startYear === endYear) return new Map([[startYear, request.totalDays]]);

  const split = workingDaysByYear(
    request.startDate,
    request.endDate,
    rules,
    request.isHalfDay && request.startDate.getTime() === request.endDate.getTime(),
  );
  const years = [...split.keys()].sort((a, b) => a - b);
  let assigned = 0;
  const out = new Map<number, number>();
  for (const year of years.slice(0, -1)) {
    const days = Math.min(split.get(year) ?? 0, request.totalDays - assigned);
    out.set(year, days);
    assigned += days;
  }
  const lastYear = years.at(-1) ?? endYear;
  out.set(lastYear, request.totalDays - assigned);
  return out;
}
