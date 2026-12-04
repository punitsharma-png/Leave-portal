import { afterEach, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppShell } from '@/components/layout/AppShell';
import { LoginPage } from '@/features/login/LoginPage';
import type { Permission } from '@/lib/types';
import { mockApi } from '@/test/mockApi';
import { FakeSubscription, FCM, pushBrowser, resetPushBrowser } from '@/test/pushBrowser';
import { router } from '@/test/navigation';
import { makeUser, renderWithApp } from '@/test/render';
import { useAuth } from './AuthProvider';
import { RequireAuth, RequirePermission } from './guards';
import { homePath, isActivePath, navFor, safeNext, splitForBottomBar } from './navigation';

afterEach(() => vi.restoreAllMocks());

const EMPLOYEE: Permission[] = ['dashboard.view', 'leave.apply', 'request.view_own'];
const HR: Permission[] = [
  'dashboard.view',
  'dashboard.insights',
  'approvals.manage',
  'holidays.manage',
  'presence.view_history',
];
const ADMIN: Permission[] = [...HR, 'users.manage', 'roles.manage', 'settings.manage'];

describe('navigation from permissions', () => {
  it('builds the sidebar for each system role', () => {
    expect(navFor(EMPLOYEE).map((i) => i.label)).toEqual(['Dashboard', 'Apply Leave']);
    expect(navFor(HR).map((i) => i.label)).toEqual(['Dashboard', 'Approvals', 'Holidays']);
    expect(navFor(ADMIN).map((i) => i.label)).toEqual([
      'Dashboard',
      'Approvals',
      'Holidays',
      'Users',
      'Roles',
      'Settings',
      'Email log',
    ]);
  });

  it('never shows Apply Leave to HR or Admin', () => {
    for (const perms of [HR, ADMIN]) {
      expect(navFor(perms).some((i) => i.href === '/apply')).toBe(false);
    }
  });

  it('works for a custom role from its permissions alone', () => {
    expect(navFor(['approvals.manage', 'leave.apply']).map((i) => i.label)).toEqual([
      'Apply Leave',
      'Approvals',
    ]);
  });

  it('keeps the bottom bar to 5 slots, moving extras under More', () => {
    expect(splitForBottomBar(navFor(HR))).toMatchObject({ more: [] });
    const admin = splitForBottomBar(navFor(ADMIN));
    expect(admin.primary.map((i) => i.label)).toEqual([
      'Dashboard',
      'Approvals',
      'Holidays',
      'Users',
    ]);
    expect(admin.more.map((i) => i.label)).toEqual(['Roles', 'Settings', 'Email log']);
  });

  it('lands each user on the first page they may open', () => {
    expect(homePath(EMPLOYEE)).toBe('/dashboard');
    expect(homePath(['approvals.manage'])).toBe('/approvals');
    expect(homePath([])).toBe('/no-access');
  });

  it('matches active paths without false prefixes', () => {
    expect(isActivePath('/admin/users', '/admin/users')).toBe(true);
    expect(isActivePath('/admin/users/1', '/admin/users')).toBe(true);
    expect(isActivePath('/approvals-old', '/approvals')).toBe(false);
  });

  it('only accepts same-site paths after login', () => {
    expect(safeNext('/approvals?status=PENDING')).toBe('/approvals?status=PENDING');
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil',
      '/login',
      '/api/x',
      '',
    ]) {
      expect(safeNext(bad)).toBeNull();
    }
    expect(safeNext(null)).toBeNull();
  });
});

describe('route protection', () => {
  it('sends signed-out users to /login, remembering the page and its filters', async () => {
    renderWithApp(
      <RequireAuth>
        <p>secret</p>
      </RequireAuth>,
      { user: null, path: '/approvals?status=PENDING' },
    );
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith(
        `/login?next=${encodeURIComponent('/approvals?status=PENDING')}`,
      ),
    );
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
  });

  it('blocks a page the role lacks the permission for', async () => {
    renderWithApp(
      <RequirePermission permission="settings.manage">
        <p>settings</p>
      </RequirePermission>,
      { user: makeUser(EMPLOYEE), path: '/admin/settings' },
    );
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
    expect(screen.queryByText('settings')).not.toBeInTheDocument();
  });

  it.each([
    ['HR', HR],
    ['ADMIN', ADMIN],
  ])('redirects %s away from /apply', async (role, perms) => {
    renderWithApp(
      <RequirePermission permission="leave.apply" redirect>
        <p>apply form</p>
      </RequirePermission>,
      { user: makeUser(perms, role), path: '/apply' },
    );
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByText('apply form')).not.toBeInTheDocument();
  });

  it('shows only permitted links in the shell, with the role', async () => {
    renderWithApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
      { user: makeUser(HR, 'HR'), path: '/approvals' },
    );
    const nav = (await screen.findAllByRole('navigation', { name: 'Main navigation' }))[0];
    expect(nav).toHaveTextContent('Approvals');
    expect(nav).toHaveTextContent('Holidays');
    expect(nav).not.toHaveTextContent('Apply Leave');
    expect(nav).not.toHaveTextContent('Settings');
    const active = screen.getAllByRole('link', { name: 'Approvals' })[0];
    expect(active).toHaveAttribute('aria-current', 'page');
    // the name and email live in the avatar menu, not the top bar
    expect(screen.getByText('HR')).toBeInTheDocument();
    expect(screen.queryByText('Rohan Verma')).not.toBeInTheDocument();
  });

  it('gives Admin a "More" tab on mobile for the extra pages', async () => {
    const user = userEvent.setup();
    renderWithApp(
      <AppShell>
        <p>page</p>
      </AppShell>,
      { user: makeUser(ADMIN, 'ADMIN'), path: '/dashboard' },
    );
    await user.click(screen.getByRole('button', { name: 'More' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Roles');
    expect(dialog).toHaveTextContent('Settings');
  });
});

describe('session switching (regression: login did nothing until a page reload)', () => {
  function WhoAmI() {
    const { user, login, logout } = useAuth();
    return (
      <div>
        <p>signed in as: {user?.name ?? 'nobody'}</p>
        <button type="button" onClick={() => void login('rohan@acme.test', 'Employee@123')}>
          do login
        </button>
        <button type="button" onClick={() => void logout()}>
          do logout
        </button>
      </div>
    );
  }

  it('updates every consumer immediately on login and on logout', async () => {
    const signedIn = makeUser(EMPLOYEE);
    mockApi({
      'POST /auth/login': () => ({ user: signedIn }),
      'POST /auth/logout': () => ({}),
    });
    const user = userEvent.setup();
    renderWithApp(<WhoAmI />, { user: null, path: '/login' });
    expect(screen.getByText('signed in as: nobody')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'do login' }));
    expect(await screen.findByText('signed in as: Rohan Verma')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'do logout' }));
    expect(await screen.findByText('signed in as: nobody')).toBeInTheDocument();
  });

  it('signing out first stops push on this device (a shared phone must not keep getting it)', async () => {
    const device = new FakeSubscription(`${FCM}shared-phone`);
    pushBrowser({ permission: 'granted', existing: device });
    const spies = mockApi({
      'DELETE /push/subscriptions': () => undefined,
      'POST /auth/logout': () => ({}),
    });
    const user = userEvent.setup();
    renderWithApp(<WhoAmI />, { user: makeUser(EMPLOYEE), path: '/dashboard' });
    await user.click(screen.getByRole('button', { name: 'do logout' }));
    expect(await screen.findByText('signed in as: nobody')).toBeInTheDocument();

    expect(spies.delete).toHaveBeenCalledWith('/push/subscriptions', {
      data: { endpoint: `${FCM}shared-phone` },
    });
    expect(device.unsubscribe).toHaveBeenCalled();
    // while the session still existed
    const removed = spies.delete.mock.invocationCallOrder[0] ?? 0;
    const loggedOut = spies.post.mock.invocationCallOrder[0] ?? 0;
    expect(removed).toBeLessThan(loggedOut);
    resetPushBrowser();
  });
});

describe('login form', () => {
  it('validates before calling the API', async () => {
    const user = userEvent.setup();
    renderWithApp(<LoginPage />, { user: null, path: '/login' });
    await user.click(await screen.findByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/), 'not-an-email');
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
  });

  it('toggles password visibility', async () => {
    const user = userEvent.setup();
    renderWithApp(<LoginPage />, { user: null, path: '/login' });
    const password = await screen.findByLabelText(/^Password/);
    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
  });

  it('sends an already signed-in user to ?next (same-site only) or home', async () => {
    renderWithApp(<LoginPage />, {
      user: makeUser(EMPLOYEE),
      path: '/login?next=%2Fapply',
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/apply'));
    router.replace.mockClear();
    renderWithApp(<LoginPage />, {
      user: makeUser(EMPLOYEE),
      path: '/login?next=https%3A%2F%2Fevil.example',
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/dashboard'));
  });
});
