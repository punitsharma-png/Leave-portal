import { afterEach, describe, expect, it, vi } from 'vitest';
import { rangeFor } from '@/features/dashboard/TrendChart';
import { relativeTime } from '@/features/notifications/NotificationRow';
import { countdown } from '@/features/plans/format';
import { companyDay, companyYear, resetTimeForTests, syncServerClock } from './time';

/** The server says it is 2 Dec 2026, 10:30 IST; then this computer's date is moved a year ahead. */
function serverDayWithWrongComputerDate(): void {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  resetTimeForTests();
  syncServerClock(Date.parse('2026-12-02T05:00:00Z'));
  vi.setSystemTime(new Date('2027-09-15T12:00:00Z'));
}

afterEach(() => {
  vi.useRealTimers();
  resetTimeForTests();
});

describe('screens that need "today" follow the server, not the computer date', () => {
  it('the company day and year', () => {
    serverDayWithWrongComputerDate();
    expect(companyDay()).toBe('2026-12-02');
    expect(companyYear()).toBe(2026);
  });

  it('the dashboard trend presets', () => {
    serverDayWithWrongComputerDate();
    expect(rangeFor('3')).toEqual({ from: '2026-10', to: '2026-12' });
    expect(rangeFor('year')).toEqual({ from: '2026-01', to: '2026-12' });
  });

  it('the year rolls over at midnight IST, not at midnight on the computer', () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    resetTimeForTests();
    // 18:45Z on 31 Dec is already 00:15 on 1 Jan in India
    syncServerClock(Date.parse('2026-12-31T18:45:00Z'));
    expect(companyDay()).toBe('2027-01-01');
    expect(companyYear()).toBe(2027);
  });

  it('"x ago" and "in x" are measured against the server clock', () => {
    serverDayWithWrongComputerDate();
    expect(relativeTime('2026-12-02T04:59:30Z')).toBe('just now');
    expect(relativeTime('2026-12-02T04:30:00Z')).toBe('30 minutes ago');
    expect(countdown('2026-12-02T05:45:00Z')).toBe('in 45 min');
  });
});
