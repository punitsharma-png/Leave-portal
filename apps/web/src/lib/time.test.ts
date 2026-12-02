import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  companyDay,
  companyMonth,
  formatDate,
  formatDateTime,
  formatMinutes,
  formatTime,
  resetTimeForTests,
  serverNow,
  serverNowMs,
  setCompanyTimeZone,
  syncServerClock,
  syncServerClockFromHeader,
} from './time';

afterEach(() => {
  vi.useRealTimers();
  resetTimeForTests();
});

/**
 * The same strings must come out whatever zone this machine is in: the suite is run with
 * TZ=America/New_York and TZ=Asia/Tokyo as well (see the `test:tz` script).
 */
describe('company time formatting (IST)', () => {
  it('05:00Z shows as 10:30 AM', () => {
    expect(formatTime('2026-12-02T05:00:00Z')).toBe('10:30 AM');
  });

  it('18:30Z shows as 12:00 AM on the next IST day', () => {
    expect(formatTime('2026-12-02T18:30:00Z')).toBe('12:00 AM');
    expect(formatDate('2026-12-02T18:30:00Z')).toBe('3 Dec 2026');
    expect(formatDateTime('2026-12-02T18:30:00Z')).toBe('3 Dec 2026, 12:00 AM');
  });

  it('19:00Z belongs to the next IST calendar day', () => {
    expect(companyDay('2026-12-02T19:00:00Z')).toBe('2026-12-03');
    expect(companyDay('2026-12-02T18:29:59Z')).toBe('2026-12-02');
  });

  it('month boundaries follow IST', () => {
    expect(companyMonth('2026-11-30T18:29:59Z')).toBe('2026-11');
    expect(companyMonth('2026-11-30T18:30:00Z')).toBe('2026-12');
    expect(companyMonth('2026-12-31T19:00:00Z')).toBe('2027-01');
  });

  it('uses the company zone from the settings, and ignores one that does not exist', () => {
    setCompanyTimeZone('America/New_York');
    expect(formatTime('2026-12-02T15:00:00Z')).toBe('10:00 AM');
    setCompanyTimeZone('Not/AZone');
    expect(formatTime('2026-12-02T15:00:00Z')).toBe('10:00 AM');
    setCompanyTimeZone(undefined);
    expect(formatTime('2026-12-02T15:00:00Z')).toBe('10:00 AM');
  });

  it('an explicit zone wins over the module zone', () => {
    expect(formatTime('2026-12-02T05:00:00Z', 'UTC')).toBe('5:00 AM');
  });

  it('formats minutes as hours and minutes', () => {
    expect(formatMinutes(0)).toBe('0h 00m');
    expect(formatMinutes(492)).toBe('8h 12m');
  });
});

describe('the server clock', () => {
  it('follows the server, not this computer, even if the computer clock is moved', () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    vi.setSystemTime(new Date('2026-12-02T05:00:00Z'));
    syncServerClock(Date.parse('2026-12-02T05:00:00Z'));
    expect(serverNow().toISOString()).toBe('2026-12-02T05:00:00.000Z');

    // Ten minutes pass...
    vi.advanceTimersByTime(10 * 60_000);
    expect(serverNow().toISOString()).toBe('2026-12-02T05:10:00.000Z');

    // ...then someone sets the computer's date to next year. The server's time does not move.
    const before = serverNowMs();
    vi.setSystemTime(new Date('2027-06-01T00:00:00Z'));
    expect(Math.abs(serverNowMs() - before)).toBeLessThan(50);
    expect(companyDay()).toBe('2026-12-02');
    expect(companyMonth()).toBe('2026-12');
  });

  it('measures elapsed time from the server instants, not from the computer date', () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    syncServerClock(Date.parse('2026-12-02T10:00:00Z'));
    const checkedInAt = Date.parse('2026-12-02T05:00:00Z');
    vi.advanceTimersByTime(30 * 60_000);
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
    expect(Math.round((serverNowMs() - checkedInAt) / 60_000)).toBe(5 * 60 + 30);
  });

  it('takes the answer header only when it is not fresh, and rounds up half a second', () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    syncServerClock(Date.parse('2026-12-02T05:00:00.250Z'));
    // a header right after a precise answer is ignored
    syncServerClockFromHeader('Wed, 02 Dec 2026 05:00:09 GMT');
    expect(serverNow().toISOString()).toBe('2026-12-02T05:00:00.250Z');
    // later, the header re-syncs (the timer can pause when a laptop sleeps)
    vi.advanceTimersByTime(60_000);
    syncServerClockFromHeader('Wed, 02 Dec 2026 05:01:00 GMT');
    expect(serverNow().toISOString()).toBe('2026-12-02T05:01:00.500Z');
  });

  it('ignores a missing or broken header and a broken sync', () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    vi.setSystemTime(new Date('2026-12-02T05:00:00Z'));
    resetTimeForTests(); // the fallback anchor is taken from the (fake) computer clock
    syncServerClockFromHeader(undefined);
    syncServerClockFromHeader('not a date');
    syncServerClock(Number.NaN);
    expect(serverNow().toISOString()).toBe('2026-12-02T05:00:00.000Z');
  });
});
