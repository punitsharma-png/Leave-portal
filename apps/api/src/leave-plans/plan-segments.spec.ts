import { toIsoDate } from '../common/dates';
import { buildPlan, type PlanBuildContext, type PlanDayInput } from './plan-segments';

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
// December 2026: Mon 7 ... Fri 11, Sat 12, Sun 13, Mon 14 ... Fri 18
const ctx = (over: Partial<PlanBuildContext> = {}): PlanBuildContext => ({
  rules: { weekendDays: [0, 6], holidays: new Set(over.rules?.holidays ?? []) },
  holidayNames: new Map(),
  today: d('2026-12-01'),
  maxCalendarDays: 31,
  allowPastDates: false,
  ...over,
});
const CASUAL = 2;
const SICK = 1;
const leave = (
  date: string,
  leaveTypeId = CASUAL,
  halfDay?: 'FIRST_HALF' | 'SECOND_HALF',
): PlanDayInput => ({
  date,
  action: 'LEAVE',
  leaveTypeId,
  halfDay: halfDay ?? null,
});
const wfh = (date: string): PlanDayInput => ({ date, action: 'WFH' });
const office = (date: string): PlanDayInput => ({ date, action: 'OFFICE' });
const spans = (r: ReturnType<typeof buildPlan>) =>
  r.segments.map(
    (s) =>
      `${s.type}${s.leaveTypeId ? `:${s.leaveTypeId}` : ''}${s.isHalfDay ? `/${s.halfDaySession}` : ''} ${toIsoDate(s.startDate)}..${toIsoDate(s.endDate)} (${s.dates.length})`,
  );

describe('buildPlan', () => {
  it('builds the example: Mon-Tue Leave, Wed-Thu WFH, Fri Leave (weekend skipped)', () => {
    const r = buildPlan(
      {
        startDate: d('2026-12-07'),
        endDate: d('2026-12-13'),
        days: [
          leave('2026-12-07'),
          leave('2026-12-08'),
          wfh('2026-12-09'),
          wfh('2026-12-10'),
          leave('2026-12-11'),
        ],
      },
      ctx(),
    );
    expect(r.issues).toEqual([]);
    expect(spans(r)).toEqual([
      'LEAVE:2 2026-12-07..2026-12-08 (2)',
      'WFH 2026-12-09..2026-12-10 (2)',
      'LEAVE:2 2026-12-11..2026-12-11 (1)',
    ]);
    expect(r.rows.filter((x) => x.status === 'WEEKEND').map((x) => x.date)).toEqual([
      '2026-12-12',
      '2026-12-13',
    ]);
  });

  it('merges the same action across a weekend, and across a holiday', () => {
    const r = buildPlan(
      {
        startDate: d('2026-12-10'),
        endDate: d('2026-12-16'),
        days: ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-16'].map((x) => leave(x)),
      },
      ctx({
        rules: { weekendDays: [0, 6], holidays: new Set(['2026-12-15']) },
        holidayNames: new Map([['2026-12-15', 'Founders Day']]),
      }),
    );
    expect(spans(r)).toEqual(['LEAVE:2 2026-12-10..2026-12-16 (4)']);
    expect(r.rows.find((x) => x.date === '2026-12-15')).toMatchObject({
      status: 'HOLIDAY',
      holiday: 'Founders Day',
      action: null,
    });
  });

  it('an Office day splits a segment; a missing working day counts as Office', () => {
    const r = buildPlan(
      {
        startDate: d('2026-12-07'),
        endDate: d('2026-12-10'),
        days: [wfh('2026-12-07'), office('2026-12-08'), wfh('2026-12-09')],
      },
      ctx(),
    );
    expect(spans(r)).toEqual(['WFH 2026-12-07..2026-12-07 (1)', 'WFH 2026-12-09..2026-12-09 (1)']);
    expect(r.rows.find((x) => x.date === '2026-12-10')?.action).toBe('OFFICE');
  });

  it('a different leave type starts a new segment', () => {
    const r = buildPlan(
      {
        startDate: d('2026-12-07'),
        endDate: d('2026-12-08'),
        days: [leave('2026-12-07', CASUAL), leave('2026-12-08', SICK)],
      },
      ctx(),
    );
    expect(spans(r)).toEqual([
      'LEAVE:2 2026-12-07..2026-12-07 (1)',
      'LEAVE:1 2026-12-08..2026-12-08 (1)',
    ]);
  });

  it('a half day is always its own segment', () => {
    const r = buildPlan(
      {
        startDate: d('2026-12-07'),
        endDate: d('2026-12-09'),
        days: [
          leave('2026-12-07'),
          leave('2026-12-08', CASUAL, 'SECOND_HALF'),
          leave('2026-12-09'),
        ],
      },
      ctx(),
    );
    expect(spans(r)).toEqual([
      'LEAVE:2 2026-12-07..2026-12-07 (1)',
      'LEAVE:2/SECOND_HALF 2026-12-08..2026-12-08 (1)',
      'LEAVE:2 2026-12-09..2026-12-09 (1)',
    ]);
  });

  it('weekends and holidays are never actionable', () => {
    const r = buildPlan(
      {
        startDate: d('2026-12-11'),
        endDate: d('2026-12-14'),
        days: [leave('2026-12-11'), leave('2026-12-12')],
      },
      ctx(),
    );
    expect(r.issues.map((i) => i.code)).toEqual(['NOT_A_WORKING_DAY']);
    expect(spans(r)).toEqual(['LEAVE:2 2026-12-11..2026-12-11 (1)']);
  });

  it('rejects empty plans, past starts, long ranges, duplicates and days outside the range', () => {
    expect(
      buildPlan(
        { startDate: d('2026-12-07'), endDate: d('2026-12-08'), days: [] },
        ctx(),
      ).issues.map((i) => i.code),
    ).toEqual(['NOTHING_TO_SUBMIT']);
    expect(
      buildPlan(
        { startDate: d('2026-11-30'), endDate: d('2026-11-30'), days: [wfh('2026-11-30')] },
        ctx(),
      ).issues.map((i) => i.code),
    ).toEqual(['PAST_DATE']);
    expect(
      buildPlan(
        { startDate: d('2026-11-30'), endDate: d('2026-11-30'), days: [wfh('2026-11-30')] },
        ctx({ allowPastDates: true }),
      ).issues,
    ).toEqual([]);
    expect(
      buildPlan(
        { startDate: d('2026-12-01'), endDate: d('2027-01-05'), days: [] },
        ctx(),
      ).issues.map((i) => i.code),
    ).toEqual(['RANGE_TOO_LONG']);
    expect(
      buildPlan(
        {
          startDate: d('2026-12-07'),
          endDate: d('2026-12-08'),
          days: [wfh('2026-12-07'), wfh('2026-12-07'), wfh('2026-12-20')],
        },
        ctx(),
      ).issues.map((i) => i.code),
    ).toEqual(['DUPLICATE_DAY', 'DAY_OUTSIDE_RANGE']);
    expect(
      buildPlan(
        { startDate: d('2026-12-08'), endDate: d('2026-12-07'), days: [] },
        ctx(),
      ).issues.map((i) => i.code),
    ).toEqual(['INVALID_RANGE']);
  });
});
