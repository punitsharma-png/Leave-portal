import { parseIsoDate } from '../common/dates';
import { DEFAULT_SETTINGS } from '../settings/settings.defaults';
import { storedDaysByYear } from './request-days';
import {
  type BalanceSnapshot,
  conflicts,
  type EvaluationContext,
  evaluateRequest,
  type ExistingRequest,
  type IssueCode,
  type RequestDraft,
} from './request-rules';

const d = parseIsoDate;
// Nov 2026: Mon 23 .. Fri 27, Sat 28, Sun 29, Mon 30. Dec 25 2026 is a Friday.
const HOLIDAYS = ['2026-12-25', '2027-01-01'];
const CASUAL = {
  id: 2,
  name: 'Casual',
  isActive: true,
  defaultDays: 12,
  hasBalance: true,
  isPaid: true,
};

function ctx(overrides: Partial<EvaluationContext> = {}): EvaluationContext {
  return {
    today: d('2026-11-27'),
    settings: {
      allowPastDates: DEFAULT_SETTINGS.allowPastDates,
      enforceLeaveBalance: DEFAULT_SETTINGS.enforceLeaveBalance,
      maxNegativeBalance: DEFAULT_SETTINGS.maxNegativeBalance,
      wfhMonthlyLimit: DEFAULT_SETTINGS.wfhMonthlyLimit,
      wfhLimitMode: DEFAULT_SETTINGS.wfhLimitMode,
      allowHalfDay: DEFAULT_SETTINGS.allowHalfDay,
    },
    rules: { weekendDays: [0, 6], holidays: new Set(HOLIDAYS) },
    leaveType: CASUAL,
    balances: new Map<number, BalanceSnapshot>([
      [2026, { allocated: 12, carriedForward: 0, used: 2, pending: 1 }], // 9 remaining
    ]),
    others: [],
    draftCreatedAt: null,
    ...overrides,
  };
}

const leave = (start: string, end = start, extra: Partial<RequestDraft> = {}): RequestDraft => ({
  type: 'LEAVE',
  leaveTypeId: CASUAL.id,
  startDate: d(start),
  endDate: d(end),
  isHalfDay: false,
  halfDaySession: null,
  ...extra,
});
const wfh = (start: string, end = start, extra: Partial<RequestDraft> = {}): RequestDraft => ({
  ...leave(start, end, extra),
  type: 'WFH',
  leaveTypeId: null,
});
const existing = (
  start: string,
  end = start,
  extra: Partial<ExistingRequest> = {},
): ExistingRequest => ({
  id: 'x',
  type: 'LEAVE',
  status: 'APPROVED',
  createdAt: new Date('2026-11-01T10:00:00Z'),
  startDate: d(start),
  endDate: d(end),
  isHalfDay: false,
  halfDaySession: null,
  ...extra,
});
const errorCodes = (draft: RequestDraft, c: EvaluationContext = ctx()): IssueCode[] =>
  evaluateRequest(draft, c)
    .issues.filter((i) => i.severity === 'error')
    .map((i) => i.code);

describe('evaluateRequest', () => {
  describe('working days', () => {
    it('skips weekends', () => {
      expect(evaluateRequest(leave('2026-11-27', '2026-11-30'), ctx()).totalDays).toBe(2);
    });

    it('skips company holidays', () => {
      expect(evaluateRequest(leave('2026-12-21', '2026-12-25'), ctx()).totalDays).toBe(4);
    });

    it('rejects a range with no working days', () => {
      expect(errorCodes(leave('2026-11-28', '2026-11-29'))).toEqual(['NO_WORKING_DAYS']);
      expect(errorCodes(leave('2026-12-25'))).toEqual(['NO_WORKING_DAYS']);
    });

    it('rejects end before start and absurdly long ranges', () => {
      expect(errorCodes(leave('2026-12-02', '2026-12-01'))).toEqual(['INVALID_RANGE']);
      expect(errorCodes(leave('2026-01-01', '2027-06-01'))).toEqual(['RANGE_TOO_LONG']);
    });
  });

  describe('half day', () => {
    it('counts 0.5 on a single date, for leave and WFH', () => {
      const draft = leave('2026-12-01', '2026-12-01', {
        isHalfDay: true,
        halfDaySession: 'FIRST_HALF',
      });
      expect(evaluateRequest(draft, ctx()).totalDays).toBe(0.5);
      expect(
        evaluateRequest(
          wfh('2026-12-01', '2026-12-01', { isHalfDay: true, halfDaySession: 'SECOND_HALF' }),
          ctx(),
        ).totalDays,
      ).toBe(0.5);
    });

    it('requires a single date and a session', () => {
      expect(
        errorCodes(
          leave('2026-12-01', '2026-12-02', { isHalfDay: true, halfDaySession: 'FIRST_HALF' }),
        ),
      ).toContain('HALF_DAY_RANGE');
      expect(errorCodes(leave('2026-12-01', '2026-12-01', { isHalfDay: true }))).toContain(
        'HALF_DAY_SESSION',
      );
    });

    it('respects the allowHalfDay setting per type', () => {
      const c = ctx({ settings: { ...ctx().settings, allowHalfDay: { leave: false, wfh: true } } });
      const half = { isHalfDay: true, halfDaySession: 'FIRST_HALF' as const };
      expect(errorCodes(leave('2026-12-01', '2026-12-01', half), c)).toEqual(['HALF_DAY_DISABLED']);
      expect(errorCodes(wfh('2026-12-01', '2026-12-01', half), c)).toEqual([]);
    });
  });

  describe('leave type', () => {
    it('requires a leave type for leave and forbids one for WFH', () => {
      expect(errorCodes(leave('2026-12-01'), ctx({ leaveType: null }))).toContain(
        'LEAVE_TYPE_REQUIRED',
      );
      expect(errorCodes({ ...wfh('2026-12-01'), leaveTypeId: 2 })).toContain(
        'LEAVE_TYPE_NOT_ALLOWED',
      );
    });

    it('blocks inactive leave types', () => {
      expect(
        errorCodes(leave('2026-12-01'), ctx({ leaveType: { ...CASUAL, isActive: false } })),
      ).toEqual(['LEAVE_TYPE_INACTIVE']);
    });
  });

  describe('past dates', () => {
    it('allows past dates with an info note by default', () => {
      const ev = evaluateRequest(leave('2026-11-02'), ctx());
      expect(ev.isPast).toBe(true);
      expect(ev.issues).toEqual([expect.objectContaining({ code: 'PAST_DATE', severity: 'info' })]);
    });

    it('blocks them (overridably) when allowPastDates is off', () => {
      const c = ctx({ settings: { ...ctx().settings, allowPastDates: false } });
      expect(evaluateRequest(leave('2026-11-02'), c).issues).toEqual([
        expect.objectContaining({ code: 'PAST_DATE', severity: 'error', overridable: true }),
      ]);
    });

    it('treats today as not past', () => {
      expect(evaluateRequest(leave('2026-11-27'), ctx()).isPast).toBe(false);
    });
  });

  describe('overlap', () => {
    it('blocks overlapping pending/approved requests (overridable)', () => {
      const c = ctx({ others: [existing('2026-12-01', '2026-12-03', { status: 'PENDING' })] });
      expect(evaluateRequest(leave('2026-12-03', '2026-12-04'), c).issues).toEqual([
        expect.objectContaining({ code: 'OVERLAP', overridable: true }),
      ]);
      expect(errorCodes(wfh('2026-12-02'), c)).toEqual(['OVERLAP']);
    });

    it('allows two half days on one date in different sessions', () => {
      const am = existing('2026-12-01', '2026-12-01', {
        isHalfDay: true,
        halfDaySession: 'FIRST_HALF',
      });
      const c = ctx({ others: [am] });
      expect(
        errorCodes(
          wfh('2026-12-01', '2026-12-01', { isHalfDay: true, halfDaySession: 'SECOND_HALF' }),
          c,
        ),
      ).toEqual([]);
      expect(
        errorCodes(
          leave('2026-12-01', '2026-12-01', { isHalfDay: true, halfDaySession: 'FIRST_HALF' }),
          c,
        ),
      ).toEqual(['OVERLAP']);
      expect(errorCodes(leave('2026-12-01'), c)).toEqual(['OVERLAP']); // full day vs half day
    });

    it('ignores overlap that falls only on weekends or holidays', () => {
      const c = ctx({ others: [existing('2026-11-25', '2026-11-28')] }); // Wed..Sat
      expect(errorCodes(leave('2026-11-28', '2026-11-30'), c)).toEqual([]); // Sat..Mon
      expect(
        conflicts(leave('2026-11-27', '2026-11-30'), existing('2026-11-25', '2026-11-28'), c.rules),
      ).toBe(true);
    });
  });

  describe('balance', () => {
    it('reports remaining and balance after', () => {
      const ev = evaluateRequest(leave('2026-12-01', '2026-12-03'), ctx());
      expect(ev.balance).toEqual([
        { year: 2026, allocated: 12, remaining: 9, requested: 3, after: 6 },
      ]);
      expect(ev.overBalance).toBe(false);
    });

    it('blocks (overridably) when enforcement is on and the balance is short', () => {
      const ev = evaluateRequest(leave('2026-12-01', '2026-12-14'), ctx()); // 10 days > 9
      expect(ev.overBalance).toBe(true);
      expect(ev.issues).toEqual([
        expect.objectContaining({
          code: 'INSUFFICIENT_BALANCE',
          severity: 'error',
          overridable: true,
        }),
      ]);
    });

    it('allows going negative within maxNegativeBalance, with a warning', () => {
      const c = ctx({ settings: { ...ctx().settings, maxNegativeBalance: 1 } });
      const ev = evaluateRequest(leave('2026-12-01', '2026-12-14'), c); // 10 days, 9 + 1 allowed
      expect(ev.overBalance).toBe(true);
      expect(ev.issues).toEqual([
        expect.objectContaining({ code: 'NEGATIVE_BALANCE', severity: 'warning' }),
      ]);
    });

    it('only warns when enforceLeaveBalance is off', () => {
      const c = ctx({ settings: { ...ctx().settings, enforceLeaveBalance: false } });
      const ev = evaluateRequest(leave('2026-12-01', '2026-12-31'), c);
      expect(ev.overBalance).toBe(true);
      expect(ev.issues).toEqual([
        expect.objectContaining({ code: 'INSUFFICIENT_BALANCE', severity: 'warning' }),
      ]);
    });

    it('splits a cross-year request and checks each year separately', () => {
      // Wed 30 Dec 2026 .. Mon 4 Jan 2027 (1 Jan holiday) = 2 + 1 days
      const ev = evaluateRequest(leave('2026-12-30', '2027-01-04'), ctx());
      expect(Object.fromEntries(ev.byYear)).toEqual({ 2026: 2, 2027: 1 });
      expect(ev.balance).toEqual([
        { year: 2026, allocated: 12, remaining: 9, requested: 2, after: 7 },
        { year: 2027, allocated: 12, remaining: 12, requested: 1, after: 11 }, // no row yet: default quota
      ]);
    });

    it('does not use balance for WFH', () => {
      const ev = evaluateRequest(wfh('2026-12-01', '2026-12-31'), ctx());
      expect(ev.balance).toEqual([]);
      expect(ev.overBalance).toBe(false);
    });
  });

  describe('Unpaid (no balance)', () => {
    const UNPAID = {
      id: 3,
      name: 'Unpaid',
      isActive: true,
      defaultDays: 0,
      hasBalance: false,
      isPaid: false,
    };

    it('never checks or reports a balance, however long the request', () => {
      const ev = evaluateRequest(
        { ...leave('2026-12-01', '2026-12-31'), leaveTypeId: UNPAID.id },
        ctx({ leaveType: UNPAID, balances: new Map() }),
      );
      expect(ev.totalDays).toBe(22); // Dec 2026: 23 weekdays minus Christmas
      expect(ev.balance).toEqual([]);
      expect(ev.overBalance).toBe(false);
      expect(ev.issues.map((i) => i.code)).toEqual([]);
    });

    it('still applies the other rules (overlap, working days)', () => {
      const c = ctx({ leaveType: UNPAID, others: [existing('2026-12-01')] });
      expect(errorCodes({ ...leave('2026-12-01'), leaveTypeId: UNPAID.id }, c)).toEqual([
        'OVERLAP',
      ]);
      expect(errorCodes({ ...leave('2026-12-25'), leaveTypeId: UNPAID.id }, c)).toEqual([
        'NO_WORKING_DAYS',
      ]);
    });
  });

  describe('WFH monthly limit (default 2, WARN)', () => {
    const twoApproved = [
      existing('2026-12-01', '2026-12-01', { type: 'WFH', id: 'a' }),
      existing('2026-12-02', '2026-12-02', { type: 'WFH', id: 'b' }),
    ];
    const withMode = (mode: 'WARN' | 'BLOCK' | 'OFF', others = twoApproved) =>
      ctx({ settings: { ...ctx().settings, wfhLimitMode: mode }, others });

    it('allows up to 2 days a month without a warning', () => {
      const ev = evaluateRequest(wfh('2026-12-01', '2026-12-02'), ctx());
      expect(ev.issues).toEqual([]);
      expect(ev.exceedsWfhLimit).toBe(false);
      expect(ev.wfhLimit).toEqual([
        expect.objectContaining({ month: '2026-12', taken: 0, requested: 2, total: 2, limit: 2 }),
      ]);
    });

    it('WARN: the 3rd day warns the employee but can still be submitted', () => {
      const ev = evaluateRequest(wfh('2026-12-03'), withMode('WARN'));
      expect(ev.exceedsWfhLimit).toBe(true);
      expect(ev.issues).toEqual([
        {
          code: 'WFH_LIMIT',
          severity: 'warning',
          overridable: false,
          message:
            'You already have 2 WFH days in December. This request is your 3rd (limit 2). You can still submit it.',
        },
      ]);
      expect(ev.wfhLimit[0]).toMatchObject({
        taken: 2,
        total: 3,
        takenDates: [
          { date: '2026-12-01', isHalfDay: false },
          { date: '2026-12-02', isHalfDay: false },
        ],
      });
    });

    it('BLOCK: the same request is rejected at submit', () => {
      const ev = evaluateRequest(wfh('2026-12-03'), withMode('BLOCK'));
      expect(ev.exceedsWfhLimit).toBe(true);
      expect(ev.issues).toEqual([
        expect.objectContaining({
          code: 'WFH_LIMIT',
          severity: 'error',
          overridable: false,
          message: expect.stringMatching(/cannot be submitted/),
        }),
      ]);
    });

    it('OFF: no check at all', () => {
      const ev = evaluateRequest(wfh('2026-12-03', '2026-12-10'), withMode('OFF'));
      expect(ev.issues).toEqual([]);
      expect(ev.wfhLimit).toEqual([]);
      expect(ev.exceedsWfhLimit).toBe(false);
    });

    it('counts half days as 0.5', () => {
      const halves = [
        existing('2026-12-01', '2026-12-01', {
          type: 'WFH',
          isHalfDay: true,
          halfDaySession: 'FIRST_HALF',
        }),
        existing('2026-12-02', '2026-12-02', { type: 'WFH' }),
      ];
      const half = wfh('2026-12-03', '2026-12-03', {
        isHalfDay: true,
        halfDaySession: 'SECOND_HALF',
      });
      // 1.5 + 0.5 = 2: fine
      expect(evaluateRequest(half, ctx({ others: halves })).exceedsWfhLimit).toBe(false);
      // 1.5 + 1 = 2.5: over
      const ev = evaluateRequest(wfh('2026-12-03'), ctx({ others: halves }));
      expect(ev.exceedsWfhLimit).toBe(true);
      expect(ev.issues[0]?.message).toBe(
        'You already have 1.5 WFH days in December. This request brings it to 2.5 (limit 2). You can still submit it.',
      );
    });

    it('checks a request spanning months per month', () => {
      // Nov 30 (Mon) + Dec 1 (Tue): 1 day in each month
      const novTwo = [existing('2026-11-26', '2026-11-27', { type: 'WFH', id: 'n' })];
      const ev = evaluateRequest(wfh('2026-11-30', '2026-12-01'), ctx({ others: novTwo }));
      expect(ev.wfhLimit.map((u) => [u.month, u.total, u.exceeds])).toEqual([
        ['2026-11', 3, true],
        ['2026-12', 1, false],
      ]);
      expect(ev.issues).toHaveLength(1);
      expect(ev.issues[0]?.message).toMatch(/in November/);
    });

    it('ignores leave and rejected/other-type requests', () => {
      const mixed = [existing('2026-12-01', '2026-12-02', { type: 'LEAVE' })];
      expect(evaluateRequest(wfh('2026-12-03'), ctx({ others: mixed })).exceedsWfhLimit).toBe(
        false,
      );
    });

    it('when editing, counts only WFH submitted before the edited request', () => {
      const created = new Date('2026-11-10T10:00:00Z');
      const others = [
        existing('2026-12-01', '2026-12-01', {
          type: 'WFH',
          id: 'early',
          createdAt: new Date('2026-11-01T10:00:00Z'),
        }),
        existing('2026-12-02', '2026-12-02', {
          type: 'WFH',
          id: 'late',
          createdAt: new Date('2026-11-20T10:00:00Z'),
        }),
      ];
      // only "early" counts: 1 + 1 = 2, within the limit
      const ev = evaluateRequest(wfh('2026-12-03'), ctx({ others, draftCreatedAt: created }));
      expect(ev.exceedsWfhLimit).toBe(false);
      expect(ev.wfhLimit[0]?.taken).toBe(1);
      // a new request counts both
      expect(evaluateRequest(wfh('2026-12-03'), ctx({ others })).exceedsWfhLimit).toBe(true);
    });

    it('is skipped when no limit is set', () => {
      const c = ctx({
        settings: { ...ctx().settings, wfhMonthlyLimit: null },
        others: twoApproved,
      });
      expect(evaluateRequest(wfh('2026-12-03'), c).issues).toEqual([]);
    });
  });
});

describe('storedDaysByYear', () => {
  const rules = { weekendDays: [0, 6], holidays: new Set(HOLIDAYS) };

  it('uses the stored total for a single-year request', () => {
    const split = storedDaysByYear(
      { startDate: d('2026-12-01'), endDate: d('2026-12-04'), isHalfDay: false, totalDays: 3 },
      rules,
    );
    expect(Object.fromEntries(split)).toEqual({ 2026: 3 });
  });

  it('splits cross-year requests and keeps the stored total', () => {
    const split = storedDaysByYear(
      { startDate: d('2026-12-30'), endDate: d('2027-01-04'), isHalfDay: false, totalDays: 3 },
      rules,
    );
    expect(Object.fromEntries(split)).toEqual({ 2026: 2, 2027: 1 });
    // booked before 1 Jan became a holiday: the extra day stays with the last year
    const older = storedDaysByYear(
      { startDate: d('2026-12-30'), endDate: d('2027-01-04'), isHalfDay: false, totalDays: 4 },
      rules,
    );
    expect(Object.fromEntries(older)).toEqual({ 2026: 2, 2027: 2 });
  });
});
