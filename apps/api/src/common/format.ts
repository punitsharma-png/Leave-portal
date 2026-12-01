/**
 * Human-readable text shared by in-app notifications and email templates, so both say the same
 * thing. Dates are DATE values (UTC midnight), formatted without time-zone shifts.
 */
import type { HalfDaySession, RequestType } from '@prisma/client';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * "10 Dec", "10–11 Dec", "28 Nov – 2 Dec", "28 Dec 2026 – 2 Jan 2027". The year is shown when the
 * range is not entirely in `currentYear` (pass null to always show it).
 */
export function fmtDateRange(start: Date, end: Date, currentYear: number | null): string {
  const [sd, sm, sy] = [start.getUTCDate(), start.getUTCMonth(), start.getUTCFullYear()];
  const [ed, em, ey] = [end.getUTCDate(), end.getUTCMonth(), end.getUTCFullYear()];
  const showYear = currentYear === null || sy !== currentYear || ey !== currentYear;
  const year = (y: number) => (showYear ? ` ${y}` : '');
  if (sy === ey && sm === em && sd === ed) return `${sd} ${MONTHS[sm]}${year(sy)}`;
  if (sy === ey && sm === em) return `${sd}–${ed} ${MONTHS[sm]}${year(sy)}`;
  if (sy === ey) return `${sd} ${MONTHS[sm]} – ${ed} ${MONTHS[em]}${year(sy)}`;
  return `${sd} ${MONTHS[sm]} ${sy} – ${ed} ${MONTHS[em]} ${ey}`;
}

/** "Mon 10 Dec" */
export function fmtDay(date: Date): string {
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** "Tue 2 Dec 2026, 10:30" in the company time zone (for deadlines such as auto-approval). */
export function fmtDateTime(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}`;
}

/** "1 day", "2.5 days", "half a day" */
export function fmtDays(days: number): string {
  if (days === 0.5) return 'half a day';
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

export interface KindInput {
  type: RequestType;
  leaveTypeName: string | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
}

/** "Casual leave", "WFH", "Sick leave (first half)" */
export function describeKind(k: KindInput, options: { showLeaveType?: boolean } = {}): string {
  const showLeaveType = options.showLeaveType ?? true;
  const base =
    k.type === 'WFH'
      ? 'WFH'
      : showLeaveType && k.leaveTypeName
        ? `${k.leaveTypeName} leave`
        : 'Leave';
  if (!k.isHalfDay) return base;
  const half = k.halfDaySession === 'SECOND_HALF' ? 'second half' : 'first half';
  return `${base} (${half})`;
}

/** "Leave" or "WFH" (titles). */
export function kindNoun(type: RequestType): string {
  return type === 'WFH' ? 'WFH' : 'Leave';
}
