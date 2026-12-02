import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfilePage } from '@/features/profile/ProfilePage';
import type { Permission } from '@/lib/types';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { AppShell } from './AppShell';

afterEach(() => vi.restoreAllMocks());

const PERMISSIONS: Permission[] = ['dashboard.view', 'leave.apply', 'request.view_own'];
const EMAIL = 'rohan@acme.test';

describe('top bar', () => {
  it('shows the role and the avatar, but neither the name nor the email', async () => {
    renderWithApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
      { user: makeUser(PERMISSIONS), path: '/dashboard' },
    );
    const bar = await screen.findByRole('banner');
    // One element tree serves desktop and mobile (CSS only hides parts), so no text means no
    // email on either.
    expect(bar).toHaveTextContent('EMPLOYEE');
    expect(bar).not.toHaveTextContent('Rohan Verma');
    expect(within(bar).getByRole('button', { name: 'Account menu' })).toBeInTheDocument();
    expect(bar).not.toHaveTextContent(EMAIL);
    expect(bar.innerHTML).not.toContain(EMAIL);
    expect(screen.queryByText(EMAIL)).not.toBeInTheDocument();
  });

  it('still shows the email at the top of the avatar menu', async () => {
    const user = userEvent.setup();
    renderWithApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
      { user: makeUser(PERMISSIONS), path: '/dashboard' },
    );
    await user.click(await screen.findByRole('button', { name: 'Account menu' }));
    const menu = await screen.findByRole('menu');
    expect(menu).toHaveTextContent('Rohan Verma');
    expect(menu).toHaveTextContent(EMAIL);
  });
});

describe('profile page', () => {
  it('still shows the email', async () => {
    mockApi({
      'GET /auth/profile': () => ({
        id: 'u-1',
        empCode: 'EMP001',
        name: 'Rohan Verma',
        email: EMAIL,
        mobile: null,
        dob: null,
        department: 'Engineering',
        designation: 'Engineer',
        joiningDate: '2026-01-15',
        mustChangePassword: false,
        passwordChangedAt: null,
        role: { id: 3, name: 'EMPLOYEE', isSystem: true },
        manager: null,
        linkedAccount: null,
        linkedFrom: null,
      }),
      'GET /balances/mine': () => ({ year: 2026, balances: [] }),
    });
    renderWithApp(<ProfilePage />, { user: makeUser(PERMISSIONS) });
    expect(await screen.findByText(EMAIL)).toBeInTheDocument();
  });
});
