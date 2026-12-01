import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPLOYEE } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { ProfilePage } from './ProfilePage';

afterEach(() => vi.restoreAllMocks());

describe('ProfilePage', () => {
  it('renders account details, balance history, and submits password change', async () => {
    const spies = mockApi({
      'GET /auth/profile': () => ({
        id: 'u-1',
        empCode: 'EMP001',
        name: 'Rohan Verma',
        email: 'rohan@acme.test',
        mobile: null,
        dob: null,
        department: 'Engineering',
        designation: 'Engineer',
        joiningDate: '2026-01-15',
        mustChangePassword: false,
        passwordChangedAt: null,
        role: { id: 3, name: 'EMPLOYEE', isSystem: true },
        manager: { id: 'u-hr', name: 'Priya Sharma', email: 'hr@acme.test' },
        linkedAccount: null,
        linkedFrom: null,
      }),
      'GET /balances/mine': () => ({
        year: 2026,
        balances: [
          {
            id: 1,
            leaveTypeId: 2,
            leaveType: 'Casual',
            leaveTypeActive: true,
            year: 2026,
            allocated: 10,
            carriedForward: 5,
            used: 2,
            pending: 0,
            remaining: 13,
            adjustments: [
              {
                id: 'adj-1',
                delta: 1,
                reason: 'Comp-off approved for 2026-11-29',
                createdAt: '2026-11-30T10:00:00Z',
                changedBy: 'Priya Sharma',
              },
            ],
          },
        ],
      }),
      'POST /auth/change-password': () => ({
        user: makeUser(EMPLOYEE),
        message: 'Password updated successfully.',
      }),
    });

    const user = userEvent.setup();
    renderWithApp(<ProfilePage />, { user: makeUser(EMPLOYEE) });

    expect(await screen.findByText('Priya Sharma (hr@acme.test)')).toBeInTheDocument();
    expect(await screen.findByText(/13 remaining/)).toBeInTheDocument();
    expect(screen.getByText(/Comp-off approved/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Current password'), 'OldPass123');
    await user.type(screen.getByLabelText('New password'), 'NewPass123');
    await user.type(screen.getByLabelText('Confirm new password'), 'NewPass123');
    await user.click(screen.getByRole('button', { name: /Update password/i }));

    await waitFor(() =>
      expect(spies.post).toHaveBeenCalledWith('/auth/change-password', {
        currentPassword: 'OldPass123',
        newPassword: 'NewPass123',
      }),
    );
  });
});
