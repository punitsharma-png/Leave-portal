/**
 * Pure planned-leave rules (no database): turns the employee's day-by-day choices into segments.
 *
 *  - Only working days count (weekends per `weekendDays`, company holidays excluded); a weekend
 *    or holiday is never actionable.
 *  - Consecutive working days with the same action and leave type form one segment, even across a
 *    weekend or holiday gap, but never across an Office day.
 *  - A half day is always its own single-date segment.
 *  - Office days create no request; a working day the client left out counts as Office.
 *  - A plan needs at least one Leave or WFH segment.
 */
import type { HalfDaySession, RequestType } from '@prisma/client';
import { addDays, eachDate, isWorkingDay, toIsoDate, type WorkingDayRules } from '../common/dates';

export type PlanAction = 'LEAVE' | 'WFH' | 'OFFICE';

export interface PlanDayInput {
  date: string;
  action: PlanAction;
  leaveTypeId?: number | null;
  halfDay?: HalfDaySession | null;
}

export type DayStatus = 'WORKING' | 'WEEKEND' | 'HOLIDAY';

export interface PlanDayRow {
  date: string;
  status: DayStatus;
  holiday: string | null;
  /** null on weekends and holidays (never actionable) */
  action: PlanAction | null;
  leaveTypeId: number | null;
  halfDay: HalfDaySession | null;
}

export interface SegmentDraft {
  type: RequestType;
  leaveTypeId: number | null;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
  startDate: Date;
  endDate: Date;
  /** the working days in it (ISO) */
  dates: string[];
}

export type PlanIssueCode =
  | 'INVALID_RANGE'
  | 'RANGE_TOO_LONG'
  | 'PAST_DATE'
  | 'DAY_OUTSIDE_RANGE'
  | 'DUPLICATE_DAY'
  | 'NOT_A_WORKING_DAY'
  | 'INVALID_DAY'
  | 'NOTHING_TO_SUBMIT';

export interface PlanIssue {
  code: PlanIssueCode;
  message: string;
}

export interface PlanBuildContext {
  rules: WorkingDayRules;
  /** ISO date -> holiday name */
  holidayNames: ReadonlyMap<string, string>;
  today: Date;
  maxCalendarDays: number;
  allowPastDates: boolean;
}

export interface PlanBuild {
  rows: PlanDayRow[];
  segments: SegmentDraft[];
  issues: PlanIssue[];
}

const DAY_MS = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function parse(value: string): Date | null {
  if (!ISO.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || toIsoDate(d) !== value ? null : d;
}

export function buildPlan(
  input: { startDate: Date; endDate: Date; days: readonly PlanDayInput[] },
  ctx: PlanBuildContext,
): PlanBuild {
  const issues: PlanIssue[] = [];
  const out: PlanBuild = { rows: [], segments: [], issues };
  const { startDate: start, endDate: end } = input;

  if (end.getTime() < start.getTime()) {
    issues.push({
      code: 'INVALID_RANGE',
      message: 'The end date must be on or after the start date',
    });
    return out;
  }
  const span = (end.getTime() - start.getTime()) / DAY_MS + 1;
  if (span > ctx.maxCalendarDays) {
    issues.push({
      code: 'RANGE_TOO_LONG',
      message: `A plan can cover at most ${ctx.maxCalendarDays} calendar days (this one covers ${span})`,
    });
    return out;
  }
  if (!ctx.allowPastDates && start.getTime() < ctx.today.getTime()) {
    issues.push({ code: 'PAST_DATE', message: 'A plan must start today or later' });
  }

  // The client's choices, by date.
  const chosen = new Map<string, PlanDayInput>();
  for (const day of input.days) {
    const date = parse(day.date);
    if (!date) {
      issues.push({ code: 'INVALID_DAY', message: `"${day.date}" is not a valid date` });
      continue;
    }
    if (date < start || date > end) {
      issues.push({
        code: 'DAY_OUTSIDE_RANGE',
        message: `${day.date} is outside the plan's dates`,
      });
      continue;
    }
    if (chosen.has(day.date)) {
      issues.push({ code: 'DUPLICATE_DAY', message: `${day.date} is listed twice` });
      continue;
    }
    chosen.set(day.date, day);
  }

  let current: SegmentDraft | null = null;
  const close = () => {
    if (current) out.segments.push(current);
    current = null;
  };

  for (const date of eachDate(start, end)) {
    const iso = toIsoDate(date);
    const choice = chosen.get(iso);
    if (!isWorkingDay(date, ctx.rules)) {
      const holiday = ctx.holidayNames.get(iso) ?? null;
      const status: DayStatus = ctx.rules.holidays.has(iso) ? 'HOLIDAY' : 'WEEKEND';
      out.rows.push({ date: iso, status, holiday, action: null, leaveTypeId: null, halfDay: null });
      if (choice && choice.action !== 'OFFICE') {
        issues.push({
          code: 'NOT_A_WORKING_DAY',
          message: `${iso} is ${status === 'HOLIDAY' ? `a holiday${holiday ? ` (${holiday})` : ''}` : 'a weekend'}: it cannot be planned`,
        });
      }
      // A weekend or holiday never breaks a segment.
      continue;
    }

    const action: PlanAction = choice?.action ?? 'OFFICE';
    const leaveTypeId = action === 'LEAVE' ? (choice?.leaveTypeId ?? null) : null;
    const halfDay = action === 'OFFICE' ? null : (choice?.halfDay ?? null);
    out.rows.push({ date: iso, status: 'WORKING', holiday: null, action, leaveTypeId, halfDay });

    if (action === 'OFFICE') {
      close();
      continue;
    }
    const type: RequestType = action;
    if (halfDay) {
      close();
      out.segments.push({
        type,
        leaveTypeId,
        isHalfDay: true,
        halfDaySession: halfDay,
        startDate: date,
        endDate: date,
        dates: [iso],
      });
      continue;
    }
    const open = current as SegmentDraft | null;
    if (open && open.type === type && open.leaveTypeId === leaveTypeId) {
      open.endDate = date;
      open.dates.push(iso);
    } else {
      close();
      current = {
        type,
        leaveTypeId,
        isHalfDay: false,
        halfDaySession: null,
        startDate: date,
        endDate: date,
        dates: [iso],
      };
    }
  }
  close();

  if (out.segments.length === 0 && !issues.some((i) => i.code === 'INVALID_RANGE')) {
    issues.push({
      code: 'NOTHING_TO_SUBMIT',
      message: 'Mark at least one working day as Leave or WFH',
    });
  }
  return out;
}

/** The window of holidays/rules a plan of `days` calendar days plus auto-approval needs. */
export function rulesWindow(today: Date, start: Date, end: Date, workingDays: number) {
  const from = start < today ? start : today;
  const lookahead = addDays(today, Math.max(14, workingDays * 3 + 14));
  return { from, to: end > lookahead ? end : lookahead };
}
