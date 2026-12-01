import { parseIsoDate } from '../common/dates';
import {
  activeWfhLimit,
  computeWfhFlags,
  monthLabel,
  ordinal,
  type WfhItem,
  wfhDaysByMonth,
} from './wfh-limit';

const d = parseIsoDate;
const rules = { weekendDays: [0, 6], holidays: new Set(['2026-12-25']) };
const item = (id: string, date: string, createdAt: string, isHalfDay = false): WfhItem => ({
  id,
  startDate: d(date),
  endDate: d(date),
  isHalfDay,
  createdAt: new Date(createdAt),
});

describe('WFH limit flags', () => {
  const a = item('a', '2026-12-01', '2026-11-01T10:00:00Z');
  const b = item('b', '2026-12-02', '2026-11-02T10:00:00Z');
  const c = item('c', '2026-12-03', '2026-11-03T10:00:00Z');

  it('flags only the request that goes over the limit, in submission order', () => {
    const flags = computeWfhFlags([c, a, b], rules, 2);
    expect(Object.fromEntries(flags)).toEqual({ a: false, b: false, c: true });
  });

  it('clears the flag when an earlier request stops counting (cancel / reject / reverse)', () => {
    // the caller passes only active requests: b was cancelled
    expect(Object.fromEntries(computeWfhFlags([a, c], rules, 2))).toEqual({ a: false, c: false });
  });

  it('counts half days as 0.5 and separates months', () => {
    const halfA = item('ha', '2026-12-01', '2026-11-01T10:00:00Z', true);
    const halfB = item('hb', '2026-12-02', '2026-11-02T10:00:00Z', true);
    const nov = item('n', '2026-11-30', '2026-11-03T10:00:00Z');
    const flags = computeWfhFlags([halfA, halfB, c, nov], rules, 2);
    expect(Object.fromEntries(flags)).toEqual({ ha: false, hb: false, c: false, n: false });
  });

  it('flags nothing when the check is off', () => {
    expect([...computeWfhFlags([a, b, c], rules, null).values()]).toEqual([false, false, false]);
    expect(activeWfhLimit({ wfhMonthlyLimit: 2, wfhLimitMode: 'OFF' })).toBeNull();
    expect(activeWfhLimit({ wfhMonthlyLimit: 2, wfhLimitMode: 'BLOCK' })).toBe(2);
    expect(activeWfhLimit({ wfhMonthlyLimit: null, wfhLimitMode: 'WARN' })).toBeNull();
  });

  it('skips weekends and holidays when counting days per month', () => {
    const span = { startDate: d('2026-12-24'), endDate: d('2026-12-28'), isHalfDay: false };
    expect(Object.fromEntries(wfhDaysByMonth(span, rules))).toEqual({ '2026-12': 2 }); // 24, 28
  });

  it('formats months and ordinals for messages', () => {
    expect(monthLabel('2026-12', 2026)).toBe('December');
    expect(monthLabel('2027-01', 2026)).toBe('January 2027');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
    ]);
  });
});
