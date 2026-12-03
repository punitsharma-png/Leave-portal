import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckInWidget } from '@/features/attendance/CheckInWidget';
import { companyMonth, resetTimeForTests } from '@/lib/time';
import type { AttendanceCalendar, AttendanceMark, CalendarMonth } from '@/lib/types';
import { EMPLOYEE, HR } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { TeamCalendar } from './TeamCalendar';

const MONTH = companyMonth();
const [Y, M] = MONTH.split('-').map(Number);

function monthFixture(): CalendarMonth {
  const last = new Date(Y, M, 0).getDate();
  const days = Array.from({ length: last }, (_, i) => {
    const d = new Date(Y, M - 1, i + 1);
    return {
      date: format(d, 'yyyy-MM-dd'),
      weekday: d.getDay(),
      isWeekend: d.getDay() === 0 || d.getDay() === 6,
      isToday: false,
      holiday: null,
      entries: [],
      othersHidden: false,
    };
  });
  return { month: MONTH, today: days[0].date, weekendDays: [0, 6], days, hiddenNotice: '' };
}

const workingDates = () =>
  monthFixture()
    .days.filter((d) => !d.isWeekend)
    .map((d) => d.date);

function marks(state: Record<string, AttendanceMark>, checkInAt: string | null = null) {
  const body: AttendanceCalendar = {
    month: MONTH,
    today: monthFixture().days[0].date,
    days: Object.entries(state).map(([date, s]) => ({
      date,
      state: s,
      checkInAt: s === 'IN_PROGRESS' ? checkInAt : null,
    })),
  };
  return body;
}

const cellFor = (date: string) =>
  screen.getByRole('button', {
    name: new RegExp(format(new Date(`${date}T00:00:00`), 'EEEE, d MMMM')),
  });

beforeEach(() => resetTimeForTests());
afterEach(() => vi.restoreAllMocks());

describe('attendance marks on my calendar', () => {
  it('shows green only for a complete day, and the other states with their own words', async () => {
    const [a, b, c, d] = workingDates();
    mockApi({
      'GET /calendar': monthFixture,
      'GET /attendance/calendar': () =>
        marks(
          { [a]: 'COMPLETE', [b]: 'IN_PROGRESS', [c]: 'MISSING_CHECKOUT', [d]: 'ABSENT' },
          '2026-12-03T04:12:00Z',
        ),
    });
    renderWithApp(<TeamCalendar />, { user: makeUser(EMPLOYEE) });
    await screen.findByRole('grid');
    await waitFor(() => expect(cellFor(a)).toHaveAccessibleName(/Present \(checked in and out\)/));

    expect(cellFor(a).className).toContain('bg-approved-tint');
    // 04:12 UTC is 9:42 AM company time
    expect(cellFor(b)).toHaveAccessibleName(/Checked in at 9:42 AM · not checked out yet/);
    expect(cellFor(b).className).not.toContain('bg-approved-tint');
    expect(cellFor(b).className).toContain('border-pending');
    expect(cellFor(c)).toHaveAccessibleName(/Check-out missing/);
    expect(cellFor(c).className).toContain('bg-pending-tint');
    expect(cellFor(d)).toHaveAccessibleName(/attendance: Absent/);
    expect(cellFor(c).querySelector('[data-attendance="MISSING_CHECKOUT"]')).not.toBeNull();
  });

  it('lists the four meanings in the legend', async () => {
    mockApi({ 'GET /calendar': monthFixture, 'GET /attendance/calendar': () => marks({}) });
    renderWithApp(<TeamCalendar />, { user: makeUser(EMPLOYEE) });
    const legend = await screen.findByRole('list', { name: 'Calendar legend' });
    for (const text of [
      'Present (checked in and out)',
      'Checked in, not checked out',
      'Missing check-out',
      'Absent',
    ])
      expect(within(legend).getByText(text)).toBeInTheDocument();
  });

  it('HR and Admin (no attendance permission) get no marks, no legend entries and no request', async () => {
    const spies = mockApi({ 'GET /calendar': monthFixture });
    renderWithApp(<TeamCalendar />, { user: makeUser(HR, 'HR') });
    const legend = await screen.findByRole('list', { name: 'Calendar legend' });
    expect(within(legend).queryByText('Missing check-out')).not.toBeInTheDocument();
    expect(spies.get.mock.calls.some(([url]) => String(url).includes('/attendance/'))).toBe(false);
  });

  it('turns green by itself after check-out', async () => {
    const [a] = workingDates();
    let out = false;
    const checkInAt = '2026-12-01T10:00:00Z';
    const record = (checkOutAt: string | null) => ({
      id: 'att-1',
      date: a,
      checkInAt,
      checkInLocationStatus: 'UNAVAILABLE',
      checkInLat: null,
      checkInLng: null,
      checkInAccuracyM: null,
      checkOutAt,
      checkOutLocationStatus: null,
      checkOutLat: null,
      checkOutLng: null,
      checkOutAccuracyM: null,
      workedMinutes: null,
      requiredMinutes: null,
      toleranceMinutes: null,
      varianceMinutes: null,
      durationStatus: null,
      dayType: 'WORKING',
    });
    mockApi({
      'GET /calendar': monthFixture,
      'GET /attendance/calendar': () =>
        marks({ [a]: out ? 'COMPLETE' : 'IN_PROGRESS' }, '2026-12-01T10:00:00Z'),
      'GET /attendance/today': () => ({
        serverNow: '2026-12-01T12:00:00.000Z',
        enabled: true,
        date: a,
        dayType: 'WORKING',
        consentRequired: false,
        locationPolicy: 'OFF',
        requiredMinutes: 480,
        wfhRequiresCheckIn: true,
        record: record(out ? '2026-12-01T12:00:00Z' : null),
      }),
      'POST /attendance/check-out': () => {
        out = true;
        return record('2026-12-01T12:00:00Z');
      },
    });
    const user = userEvent.setup();
    renderWithApp(
      <>
        <CheckInWidget />
        <TeamCalendar />
      </>,
      { user: makeUser(EMPLOYEE) },
    );
    await waitFor(() => expect(cellFor(a)).toHaveAccessibleName(/not checked out yet/));
    await user.click(await screen.findByRole('button', { name: /^check out$/i }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(cellFor(a)).toHaveAccessibleName(/Present \(checked in and out\)/));
    expect(cellFor(a).className).toContain('bg-approved-tint');
  });
});
