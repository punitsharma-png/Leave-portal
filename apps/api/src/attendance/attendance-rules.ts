import type { DayType, DurationStatus } from '@prisma/client';

/** Derive the day type at check-in from weekend/holiday rules and approved requests. */
export function resolveDayType(input: {
  isWeekend: boolean;
  isHoliday: boolean;
  approvedRequestType: 'LEAVE' | 'WFH' | null;
  isHalfDay: boolean;
}): DayType {
  if (input.isHoliday) return 'HOLIDAY';
  if (input.isWeekend) return 'WEEKEND';
  if (input.approvedRequestType === 'LEAVE' && !input.isHalfDay) return 'LEAVE';
  if (input.approvedRequestType === 'WFH') return 'WFH';
  return 'WORKING';
}

export interface DurationEvaluation {
  workedMinutes: number;
  requiredMinutes: number;
  toleranceMinutes: number;
  varianceMinutes: number;
  durationStatus: DurationStatus;
}

/**
 * The minutes expected on a day: none on a weekend, holiday or leave day that counts as extra,
 * half on an approved half-day leave, otherwise the full requirement. Used both when a record is
 * evaluated at check-out and when the check-out dialog compares the time worked so far.
 */
export function requiredMinutesFor(input: {
  requiredMinutes: number;
  dayType: DayType;
  countNonWorkingDayWorkAsExtra: boolean;
  isHalfDayLeave?: boolean;
}): number {
  const nonWorkingExtra =
    input.countNonWorkingDayWorkAsExtra &&
    (input.dayType === 'WEEKEND' || input.dayType === 'HOLIDAY' || input.dayType === 'LEAVE');
  if (nonWorkingExtra) return 0;
  return input.isHalfDayLeave ? Math.round(input.requiredMinutes / 2) : input.requiredMinutes;
}

/**
 * Computes worked minutes and duration status at check-out so future setting changes
 * never rewrite historical records.
 */
export function evaluateDuration(input: {
  checkInAt: Date;
  checkOutAt: Date;
  requiredMinutes: number;
  toleranceMinutes: number;
  dayType: DayType;
  countNonWorkingDayWorkAsExtra: boolean;
  isHalfDayLeave?: boolean;
}): DurationEvaluation {
  const workedMinutes = Math.max(
    0,
    Math.round((input.checkOutAt.getTime() - input.checkInAt.getTime()) / 60_000),
  );
  const nonWorkingExtra =
    input.countNonWorkingDayWorkAsExtra &&
    (input.dayType === 'WEEKEND' || input.dayType === 'HOLIDAY' || input.dayType === 'LEAVE');

  const requiredMinutes = requiredMinutesFor(input);

  const varianceMinutes = workedMinutes - requiredMinutes;
  let durationStatus: DurationStatus;
  if (nonWorkingExtra) {
    durationStatus = 'EXTRA';
  } else if (Math.abs(varianceMinutes) <= input.toleranceMinutes) {
    durationStatus = 'EXACT';
  } else if (varianceMinutes < 0) {
    durationStatus = 'SHORT';
  } else {
    durationStatus = 'EXTRA';
  }

  return {
    workedMinutes,
    requiredMinutes,
    toleranceMinutes: input.toleranceMinutes,
    varianceMinutes,
    durationStatus,
  };
}
