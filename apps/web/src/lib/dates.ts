import { format, parseISO } from 'date-fns';

/**
 * Dates from the API are plain calendar dates ("YYYY-MM-DD"). parseISO on a date-only string
 * gives local midnight, which is exactly what we want for display; we never convert time zones.
 */
export const toDate = (iso: string): Date => parseISO(iso);
export const toIso = (date: Date): string => format(date, 'yyyy-MM-dd');

export const fmtDay = (iso: string): string => format(toDate(iso), 'd MMM yyyy');
export const fmtShort = (iso: string): string => format(toDate(iso), 'd MMM');
export const fmtLong = (iso: string): string => format(toDate(iso), 'EEEE, d MMMM yyyy');

/** "3 Dec 2026" or "3 - 5 Dec 2026" or "30 Dec 2026 - 2 Jan 2027" */
export function fmtRange(start: string, end: string): string {
  if (start === end) return fmtDay(start);
  const s = toDate(start);
  const e = toDate(end);
  if (s.getFullYear() !== e.getFullYear()) return `${fmtDay(start)} - ${fmtDay(end)}`;
  if (s.getMonth() !== e.getMonth()) return `${format(s, 'd MMM')} - ${format(e, 'd MMM yyyy')}`;
  return `${format(s, 'd')} - ${format(e, 'd MMM yyyy')}`;
}

export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** Week rows for a month grid: `leading` blanks, the items, then blanks to fill the last row. */
export function chunkWeeks<T>(items: T[], leading: number): (T | null)[][] {
  const cells: (T | null)[] = [...Array<null>(leading).fill(null), ...items];
  while (cells.length % 7 !== 0) cells.push(null);
  const rows: (T | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

export const sessionLabel = (s: 'FIRST_HALF' | 'SECOND_HALF' | null): string =>
  s === 'SECOND_HALF' ? 'PM' : 'AM';
