import { differenceInMinutes, format, parseISO } from 'date-fns';
import { toDate } from '@/lib/dates';
import { serverNow } from '@/lib/time';
import type { PlanSegmentView, PlanTotals } from '@/lib/types';
import { days, formatNumber } from '@/lib/utils';

type SegmentLike = Pick<
  PlanSegmentView,
  'type' | 'leaveType' | 'startDate' | 'endDate' | 'isHalfDay' | 'halfDaySession'
>;

/** "Mon 7 Dec" or "Mon 7 – Tue 8 Dec" */
export function segmentDates(s: Pick<SegmentLike, 'startDate' | 'endDate'>): string {
  const a = toDate(s.startDate);
  const b = toDate(s.endDate);
  if (s.startDate === s.endDate) return format(a, 'EEE d MMM');
  const sameMonth = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();
  return `${format(a, sameMonth ? 'EEE d' : 'EEE d MMM')} – ${format(b, 'EEE d MMM')}`;
}

/** "Leave (Casual)", "WFH", "Leave (Casual), first half" */
export function segmentKind(s: SegmentLike): string {
  const base = s.type === 'WFH' ? 'WFH' : `Leave${s.leaveType ? ` (${s.leaveType.name})` : ''}`;
  if (!s.isHalfDay) return base;
  return `${base}, ${s.halfDaySession === 'SECOND_HALF' ? 'second' : 'first'} half`;
}

/** "Mon 7 – Tue 8 Dec Leave (Casual)" chips */
export function segmentChip(s: SegmentLike): string {
  return `${segmentDates(s)} ${segmentKind(s)}`;
}

/** "Casual 2 days · WFH 2 days" */
export function totalsLine(t: PlanTotals): string {
  const parts = t.leave.map((l) => `${l.name} ${days(l.days)}`);
  if (t.wfhDays > 0) parts.push(`WFH ${days(t.wfhDays)}`);
  return parts.join(' · ');
}

/** "Tue 1 Dec, 10:30" */
export function fmtDateTime(iso: string): string {
  return format(parseISO(iso), 'EEE d MMM, HH:mm');
}

/** "in 1 day 3 h", "in 45 min", "any moment now" */
export function countdown(iso: string, now: Date = serverNow()): string {
  const minutes = differenceInMinutes(parseISO(iso), now);
  if (minutes <= 0) return 'any moment now';
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `in ${hours} h`;
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  return `in ${d} day${d === 1 ? '' : 's'}${h > 0 ? ` ${h} h` : ''}`;
}

export function monthName(month: string): string {
  return format(toDate(`${month}-01`), 'MMMM');
}

export { formatNumber };
