import {
  addWorkingDaysAt,
  countWorkingDays,
  parseIsoDate,
  timeZoneOffsetMs,
  todayInTimezone,
  toIsoDate,
  workingDaysByYear,
  type WorkingDayRules,
} from './dates';

const rules = (holidays: string[] = []): WorkingDayRules => ({
  weekendDays: [0, 6],
  holidays: new Set(holidays),
});

describe('dates', () => {
  it('parses ISO dates as UTC midnight and rejects impossible dates', () => {
    expect(parseIsoDate('2026-11-27').toISOString()).toBe('2026-11-27T00:00:00.000Z');
    expect(() => parseIsoDate('2026-02-30')).toThrow();
    expect(() => parseIsoDate('27/11/2026')).toThrow();
  });

  it('skips weekends', () => {
    // Fri 27 Nov -> Mon 30 Nov 2026 = Fri + Mon
    expect(countWorkingDays(parseIsoDate('2026-11-27'), parseIsoDate('2026-11-30'), rules())).toBe(
      2,
    );
  });

  it('skips company holidays', () => {
    // Mon 21 -> Fri 25 Dec 2026, Christmas is a holiday
    expect(
      countWorkingDays(
        parseIsoDate('2026-12-21'),
        parseIsoDate('2026-12-25'),
        rules(['2026-12-25']),
      ),
    ).toBe(4);
  });

  it('respects configurable weekend days', () => {
    const fridayWeekend: WorkingDayRules = { weekendDays: [5, 6], holidays: new Set() };
    // Sun 22 -> Sat 28 Nov 2026 with Fri/Sat weekend = 5 days
    expect(
      countWorkingDays(parseIsoDate('2026-11-22'), parseIsoDate('2026-11-28'), fridayWeekend),
    ).toBe(5);
  });

  it('returns 0 for a range with no working days', () => {
    expect(countWorkingDays(parseIsoDate('2026-11-28'), parseIsoDate('2026-11-29'), rules())).toBe(
      0,
    );
  });

  it('counts a half day as 0.5 and only on a single date', () => {
    const d = parseIsoDate('2026-11-27');
    expect(countWorkingDays(d, d, rules(), true)).toBe(0.5);
    expect(() => countWorkingDays(d, parseIsoDate('2026-11-30'), rules(), true)).toThrow();
  });

  it('splits a cross-year range by year', () => {
    // Wed 30 Dec 2026 -> Mon 4 Jan 2027, 1 Jan 2027 holiday
    const split = workingDaysByYear(
      parseIsoDate('2026-12-30'),
      parseIsoDate('2027-01-04'),
      rules(['2027-01-01']),
    );
    expect(Object.fromEntries(split)).toEqual({ 2026: 2, 2027: 1 });
  });
});

describe('addWorkingDaysAt (auto-approval deadlines)', () => {
  it('Friday 10:30 in Kolkata + 2 working days = Tuesday 10:30', () => {
    // 2026-12-04 is a Friday; 05:00 UTC = 10:30 IST
    const due = addWorkingDaysAt(new Date('2026-12-04T05:00:00Z'), 2, rules(), 'Asia/Kolkata');
    expect(due.toISOString()).toBe('2026-12-08T05:00:00.000Z');
  });

  it('skips a company holiday in between', () => {
    const due = addWorkingDaysAt(
      new Date('2026-12-04T05:00:00Z'),
      2,
      rules(['2026-12-07']),
      'Asia/Kolkata',
    );
    expect(due.toISOString()).toBe('2026-12-09T05:00:00.000Z');
  });

  it('counts from the local date, not the UTC one', () => {
    // 2026-12-04 20:00 UTC is already Saturday 01:30 in Kolkata -> Tuesday 01:30 IST
    const due = addWorkingDaysAt(new Date('2026-12-04T20:00:00Z'), 2, rules(), 'Asia/Kolkata');
    expect(due.toISOString()).toBe('2026-12-07T20:00:00.000Z');
  });

  it('keeps the wall-clock time across a daylight-saving change', () => {
    // Fri 2026-03-06 09:00 EST (14:00 UTC); DST starts Sun 2026-03-08 -> Tue 09:00 EDT = 13:00 UTC
    const due = addWorkingDaysAt(new Date('2026-03-06T14:00:00Z'), 2, rules(), 'America/New_York');
    expect(due.toISOString()).toBe('2026-03-10T13:00:00.000Z');
    expect(timeZoneOffsetMs(new Date('2026-03-10T13:00:00Z'), 'America/New_York')).toBe(
      -4 * 3_600_000,
    );
  });
});

describe('the company day (the machine time zone never matters)', () => {
  const day = (iso: string) => toIsoDate(todayInTimezone('Asia/Kolkata', new Date(iso)));
  it('05:00Z is 10:30 IST, still the same IST day', () => {
    expect(day('2026-12-02T05:00:00Z')).toBe('2026-12-02');
  });
  it('18:29Z is the last minute of the IST day; 18:30Z already belongs to the next day', () => {
    expect(day('2026-12-02T18:29:59Z')).toBe('2026-12-02');
    expect(day('2026-12-02T18:30:00Z')).toBe('2026-12-03');
  });
  it('19:00Z on the 30th belongs to the 1st (a month can start before UTC does)', () => {
    expect(day('2026-11-30T19:00:00Z')).toBe('2026-12-01');
    expect(day('2026-12-31T19:00:00Z')).toBe('2027-01-01');
  });
});
