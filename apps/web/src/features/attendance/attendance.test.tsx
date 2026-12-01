import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPLOYEE, HR } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { AttendancePage } from './AttendancePage';

afterEach(() => vi.restoreAllMocks());

describe('AttendancePage', () => {
  it('allows an employee to check in and view monthly history', async () => {
    const spies = mockApi({
      'GET /attendance/today': () => ({
        enabled: true,
        date: '2026-12-01',
        dayType: 'WORKING',
        consentRequired: false,
        locationPolicy: 'OFF',
        requiredMinutes: 480,
        wfhRequiresCheckIn: true,
        record: null,
      }),
      'GET /attendance/mine': () => ({
        month: '2026-12',
        enabled: true,
        startDate: '2026-12-01',
        records: [],
        summary: { workedMinutes: 0, shortDays: 0, exactDays: 0, extraDays: 0, absentDays: 0 },
      }),
      'POST /attendance/check-in': () => ({
        id: 'att-1',
        date: '2026-12-01',
        checkInAt: '2026-12-01T09:00:00Z',
        checkInLocationStatus: 'UNAVAILABLE',
        checkInLat: null,
        checkInLng: null,
        checkInAccuracyM: null,
        checkOutAt: null,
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
      }),
    });

    const user = userEvent.setup();
    renderWithApp(<AttendancePage />, { user: makeUser(EMPLOYEE) });

    const btn = await screen.findByRole('button', { name: /Check in/i });
    await user.click(btn);
    await waitFor(() =>
      expect(spies.post).toHaveBeenCalledWith('/attendance/check-in', expect.any(Object)),
    );
  });

  it('shows location badges and coordinates in the team attendance table', async () => {
    mockApi({
      'GET /attendance/team': () => ({
        date: '2026-12-01',
        enabled: true,
        rows: [
          {
            user: {
              id: 'u-1',
              empCode: 'EMP001',
              name: 'Rohan Verma',
              department: 'Engineering',
              designation: 'Engineer',
            },
            dayType: 'WORKING',
            status: 'CHECKED_IN',
            record: {
              id: 'att-1',
              date: '2026-12-01',
              checkInAt: '2026-12-01T09:00:00Z',
              checkInLocationStatus: 'OK',
              checkInLat: 12.9716,
              checkInLng: 77.5946,
              checkInAccuracyM: 22,
              checkOutAt: null,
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
            },
          },
          {
            user: {
              id: 'u-2',
              empCode: 'EMP002',
              name: 'Ananya Nair',
              department: 'Product',
              designation: 'PM',
            },
            dayType: 'WORKING',
            status: 'CHECKED_IN',
            record: {
              id: 'att-2',
              date: '2026-12-01',
              checkInAt: '2026-12-01T09:10:00Z',
              checkInLocationStatus: 'DENIED',
              checkInLat: null,
              checkInLng: null,
              checkInAccuracyM: null,
              checkOutAt: null,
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
            },
          },
        ],
      }),
    });

    renderWithApp(<AttendancePage />, { user: makeUser(HR, 'HR') });
    expect(await screen.findByText('Location OK')).toBeInTheDocument();
    expect(screen.getByText(/12\.9716, 77\.5946/)).toBeInTheDocument();
    expect(screen.getByText('Location denied')).toBeInTheDocument();
  });
});
