/**
 * Calendar-date helpers. All dates are DATE values (no time zone): we represent them as
 * JS Dates at 00:00:00 UTC and only ever use the getUTC* accessors, which round-trips cleanly
 * with Postgres `@db.Date` columns.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function parseIsoDate(value: string): Date {
  const match = ISO_DATE.exec(value);
  if (!match) throw new Error(`Invalid date "${value}", expected YYYY-MM-DD`);
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (toIsoDate(date) !== value) throw new Error(`Invalid calendar date "${value}"`);
  return date;
}

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Inclusive list of every calendar date between start and end. */
export function eachDate(start: Date, end: Date): Date[] {
  if (end.getTime() < start.getTime()) return [];
  const out: Date[] = [];
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) out.push(new Date(t));
  return out;
}

export interface WorkingDayRules {
  /** 0 = Sunday ... 6 = Saturday */
  weekendDays: readonly number[];
  /** ISO dates (YYYY-MM-DD) of company holidays */
  holidays: ReadonlySet<string>;
}

export function isWorkingDay(date: Date, rules: WorkingDayRules): boolean {
  return !rules.weekendDays.includes(date.getUTCDay()) && !rules.holidays.has(toIsoDate(date));
}

/**
 * Working days in [start, end], grouped by calendar year (needed because balances are per year).
 * A half day counts 0.5 and must be a single date.
 */
export function workingDaysByYear(
  start: Date,
  end: Date,
  rules: WorkingDayRules,
  isHalfDay = false,
): Map<number, number> {
  if (isHalfDay && start.getTime() !== end.getTime()) {
    throw new Error('A half day must start and end on the same date');
  }
  const perDay = isHalfDay ? 0.5 : 1;
  const byYear = new Map<number, number>();
  for (const date of eachDate(start, end)) {
    if (!isWorkingDay(date, rules)) continue;
    const year = date.getUTCFullYear();
    byYear.set(year, (byYear.get(year) ?? 0) + perDay);
  }
  return byYear;
}

export function countWorkingDays(
  start: Date,
  end: Date,
  rules: WorkingDayRules,
  isHalfDay = false,
): number {
  let total = 0;
  for (const days of workingDaysByYear(start, end, rules, isHalfDay).values()) total += days;
  return total;
}

/** "Today" as a DATE in the given IANA time zone (e.g. the companyTimezone setting). */
export function todayInTimezone(timeZone: string, now: Date = new Date()): Date {
  const iso = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parseIsoDate(iso);
}

/** Moves `n` working days from `from` (n may be negative). n = 0 returns `from` unchanged. */
export function shiftWorkingDays(from: Date, n: number, rules: WorkingDayRules): Date {
  const step = n < 0 ? -1 : 1;
  let date = from;
  let remaining = Math.abs(n);
  while (remaining > 0) {
    date = addDays(date, step);
    if (isWorkingDay(date, rules)) remaining -= 1;
  }
  return date;
}

/** Offset of `timeZone` from UTC at instant `at`, in milliseconds (local = utc + offset). */
export function timeZoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant at which the wall clock in `timeZone` shows `date` (a DATE) + `msOfDay`. */
export function zonedDateTimeToUtc(date: Date, msOfDay: number, timeZone: string): Date {
  const wall = date.getTime() + msOfDay;
  let utc = wall - timeZoneOffsetMs(new Date(wall), timeZone);
  // A second pass settles instants next to a daylight-saving change.
  utc = wall - timeZoneOffsetMs(new Date(utc), timeZone);
  return new Date(utc);
}

/**
 * `n` working days after `from` at the same wall-clock time in `timeZone` (weekends and company
 * holidays skipped per `rules`). Submitted on Friday 10:30 with n = 2 -> Tuesday 10:30; submitted
 * on a weekend, counting starts from that local date (Saturday -> Tuesday for n = 2).
 */
export function addWorkingDaysAt(
  from: Date,
  n: number,
  rules: WorkingDayRules,
  timeZone: string,
): Date {
  const localDate = todayInTimezone(timeZone, from);
  const offset = timeZoneOffsetMs(from, timeZone);
  const msOfDay = from.getTime() + offset - localDate.getTime();
  return zonedDateTimeToUtc(shiftWorkingDays(localDate, n, rules), msOfDay, timeZone);
}
