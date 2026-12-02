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

  it('shows check-in and check-out times in IST, whatever zone this computer is in', async () => {
    mockApi({
      'GET /attendance/today': () => ({
        serverNow: '2026-12-01T12:00:00.000Z',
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
        records: [
          {
            id: 'att-9',
            date: '2026-12-01',
            checkInAt: '2026-12-01T05:00:00Z',
            checkInLocationStatus: 'UNAVAILABLE',
            checkInLat: null,
            checkInLng: null,
            checkInAccuracyM: null,
            checkOutAt: '2026-12-01T13:15:00Z',
            checkOutLocationStatus: 'UNAVAILABLE',
            checkOutLat: null,
            checkOutLng: null,
            checkOutAccuracyM: null,
            workedMinutes: 495,
            requiredMinutes: 480,
            toleranceMinutes: 15,
            varianceMinutes: 15,
            durationStatus: 'EXACT',
            dayType: 'WORKING',
          },
        ],
        summary: { workedMinutes: 495, shortDays: 0, exactDays: 1, extraDays: 0, absentDays: 0 },
      }),
    });
    renderWithApp(<AttendancePage />, { user: makeUser(EMPLOYEE, 'EMPLOYEE') });
    expect(await screen.findByText('10:30 AM')).toBeInTheDocument();
    expect(screen.getByText('6:45 PM')).toBeInTheDocument();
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
