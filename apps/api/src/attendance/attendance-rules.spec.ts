import {
  calendarAttendanceState,
  evaluateDuration,
  requiredMinutesFor,
  resolveDayType,
} from './attendance-rules';

describe('requiredMinutesFor', () => {
  const base = { requiredMinutes: 480, countNonWorkingDayWorkAsExtra: true } as const;
  it('is the full requirement on a working day, half on a half-day leave', () => {
    expect(requiredMinutesFor({ ...base, dayType: 'WORKING' })).toBe(480);
    expect(requiredMinutesFor({ ...base, dayType: 'WORKING', isHalfDayLeave: true })).toBe(240);
  });
  it('is zero on a weekend, holiday or leave day that counts as extra', () => {
    for (const dayType of ['WEEKEND', 'HOLIDAY', 'LEAVE'] as const) {
      expect(requiredMinutesFor({ ...base, dayType })).toBe(0);
    }
    expect(
      requiredMinutesFor({ ...base, countNonWorkingDayWorkAsExtra: false, dayType: 'WEEKEND' }),
    ).toBe(480);
  });
});

describe('attendance rules', () => {
  it('resolves day type with holiday > weekend > full-day leave > wfh > working', () => {
    expect(
      resolveDayType({
        isWeekend: true,
        isHoliday: true,
        approvedRequestType: 'WFH',
        isHalfDay: false,
      }),
    ).toBe('HOLIDAY');
    expect(
      resolveDayType({
        isWeekend: true,
        isHoliday: false,
        approvedRequestType: null,
        isHalfDay: false,
      }),
    ).toBe('WEEKEND');
    expect(
      resolveDayType({
        isWeekend: false,
        isHoliday: false,
        approvedRequestType: 'LEAVE',
        isHalfDay: false,
      }),
    ).toBe('LEAVE');
    expect(
      resolveDayType({
        isWeekend: false,
        isHoliday: false,
        approvedRequestType: 'LEAVE',
        isHalfDay: true,
      }),
    ).toBe('WORKING');
    expect(
      resolveDayType({
        isWeekend: false,
        isHoliday: false,
        approvedRequestType: 'WFH',
        isHalfDay: false,
      }),
    ).toBe('WFH');
  });

  it('evaluates worked minutes as SHORT, EXACT (within tolerance), or EXTRA', () => {
    const start = new Date('2026-12-01T09:00:00Z');
    const exact = evaluateDuration({
      checkInAt: start,
      checkOutAt: new Date('2026-12-01T16:50:00Z'), // 470m vs 480m +/- 15m
      requiredMinutes: 480,
      toleranceMinutes: 15,
      dayType: 'WORKING',
      countNonWorkingDayWorkAsExtra: true,
    });
    expect(exact).toMatchObject({
      workedMinutes: 470,
      varianceMinutes: -10,
      durationStatus: 'EXACT',
    });

    const short = evaluateDuration({
      checkInAt: start,
      checkOutAt: new Date('2026-12-01T15:00:00Z'), // 360m
      requiredMinutes: 480,
      toleranceMinutes: 15,
      dayType: 'WORKING',
      countNonWorkingDayWorkAsExtra: true,
    });
    expect(short.durationStatus).toBe('SHORT');

    const extraHoliday = evaluateDuration({
      checkInAt: start,
      checkOutAt: new Date('2026-12-01T11:30:00Z'), // 150m on holiday
      requiredMinutes: 480,
      toleranceMinutes: 15,
      dayType: 'HOLIDAY',
      countNonWorkingDayWorkAsExtra: true,
    });
    expect(extraHoliday).toMatchObject({
      workedMinutes: 150,
      requiredMinutes: 0,
      varianceMinutes: 150,
      durationStatus: 'EXTRA',
    });
  });
});

describe('calendarAttendanceState', () => {
  const base = {
    today: '2026-12-03',
    hasCheckIn: false,
    hasCheckOut: false,
    absentCandidate: true,
  };
  const state = (over: Partial<Parameters<typeof calendarAttendanceState>[0]>) =>
    calendarAttendanceState({ date: '2026-12-02', ...base, ...over });

  it('is COMPLETE only with both check-in and check-out', () => {
    expect(state({ hasCheckIn: true, hasCheckOut: true })).toBe('COMPLETE');
    expect(state({ date: '2026-12-03', hasCheckIn: true, hasCheckOut: true })).toBe('COMPLETE');
  });
  it('is IN_PROGRESS for a check-in only, today', () => {
    expect(state({ date: '2026-12-03', hasCheckIn: true })).toBe('IN_PROGRESS');
  });
  it('is MISSING_CHECKOUT, never ABSENT, for a past check-in only', () => {
    expect(state({ hasCheckIn: true })).toBe('MISSING_CHECKOUT');
    expect(state({ hasCheckIn: true, absentCandidate: false })).toBe('MISSING_CHECKOUT');
  });
  it('is ABSENT only for a past candidate day without a record', () => {
    expect(state({})).toBe('ABSENT');
    expect(state({ absentCandidate: false })).toBeNull();
    expect(state({ date: '2026-12-03' })).toBeNull();
  });
  it('marks nothing in the future', () => {
    expect(state({ date: '2026-12-04', hasCheckIn: true, hasCheckOut: true })).toBeNull();
    expect(state({ date: '2026-12-04' })).toBeNull();
  });
});
