import { describeKind, fmtDateRange, fmtDateTime, fmtDay, fmtDays } from './format';

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('fmtDateRange', () => {
  it('formats one day, a range in one month, across months and across years', () => {
    expect(fmtDateRange(d('2026-12-10'), d('2026-12-10'), 2026)).toBe('10 Dec');
    expect(fmtDateRange(d('2026-12-10'), d('2026-12-11'), 2026)).toBe('10–11 Dec');
    expect(fmtDateRange(d('2026-11-28'), d('2026-12-02'), 2026)).toBe('28 Nov – 2 Dec');
    expect(fmtDateRange(d('2026-12-28'), d('2027-01-02'), 2026)).toBe('28 Dec 2026 – 2 Jan 2027');
  });

  it('shows the year when the range is not in the current year', () => {
    expect(fmtDateRange(d('2027-03-01'), d('2027-03-02'), 2026)).toBe('1–2 Mar 2027');
    expect(fmtDateRange(d('2026-03-01'), d('2026-03-01'), null)).toBe('1 Mar 2026');
  });
});

describe('fmtDateTime / fmtDay / fmtDays', () => {
  it('formats in the company time zone', () => {
    // 05:00 UTC = 10:30 in Kolkata
    expect(fmtDateTime(new Date('2026-12-01T05:00:00Z'), 'Asia/Kolkata')).toBe(
      'Tue 1 Dec 2026, 10:30',
    );
  });

  it('formats a weekday and day counts', () => {
    expect(fmtDay(d('2026-12-07'))).toBe('Mon 7 Dec');
    expect(fmtDays(0.5)).toBe('half a day');
    expect(fmtDays(1)).toBe('1 day');
    expect(fmtDays(2.5)).toBe('2.5 days');
  });
});

describe('describeKind', () => {
  const leave = {
    type: 'LEAVE' as const,
    leaveTypeName: 'Casual',
    isHalfDay: false,
    halfDaySession: null,
  };

  it('names the leave type unless hidden', () => {
    expect(describeKind(leave)).toBe('Casual leave');
    expect(describeKind(leave, { showLeaveType: false })).toBe('Leave');
    expect(describeKind({ ...leave, type: 'WFH', leaveTypeName: null })).toBe('WFH');
  });

  it('adds the half-day session', () => {
    expect(describeKind({ ...leave, isHalfDay: true, halfDaySession: 'SECOND_HALF' })).toBe(
      'Casual leave (second half)',
    );
  });
});
