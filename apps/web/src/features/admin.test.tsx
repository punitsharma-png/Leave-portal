import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import type { RoleView, UserView } from '@/lib/types';
import { ADMIN, EMPLOYEE, HR, LEAVE_TYPES, SETTINGS } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { RolesPage } from './roles/RolesPage';
import { SettingsPage } from './settings/SettingsPage';
import { UsersPage } from './users/UsersPage';

afterEach(() => vi.restoreAllMocks());

const ROLES: RoleView[] = [
  { id: 1, name: 'ADMIN', description: null, permissions: ADMIN, isSystem: true, userCount: 1 },
  { id: 2, name: 'HR', description: null, permissions: HR, isSystem: true, userCount: 1 },
  {
    id: 3,
    name: 'EMPLOYEE',
    description: null,
    permissions: EMPLOYEE,
    isSystem: true,
    userCount: 7,
  },
];

const KARAN: UserView = {
  id: 'u-karan',
  empCode: 'EMP005',
  name: 'Karan Patel',
  email: 'karan@acme.test',
  mobile: null,
  dob: null,
  department: 'Finance',
  designation: 'Accountant',
  joiningDate: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
  role: { id: 3, name: 'EMPLOYEE', isSystem: true },
  isTracked: true,
  manager: null,
  linkedAccount: null,
  linkedFrom: null,
};
const PRIYA_EMP: UserView = {
  ...KARAN,
  id: 'u-priya',
  empCode: 'EMP007',
  name: 'Priya Sharma',
  email: 'priya@acme.test',
  department: 'Human Resources',
  linkedFrom: { id: 'u-hr', name: 'Priya Sharma', email: 'hr@acme.test', isActive: true },
};
const HR_STAFF: UserView = {
  ...KARAN,
  id: 'u-hr',
  empCode: 'HR001',
  name: 'Priya Sharma',
  email: 'hr@acme.test',
  role: { id: 2, name: 'HR', isSystem: true },
  isTracked: false,
  linkedAccount: { id: 'u-priya', name: 'Priya Sharma', email: 'priya@acme.test', isActive: true },
};
const ME_ADMIN: UserView = {
  ...KARAN,
  id: 'u-1',
  name: 'Rohan Verma',
  empCode: 'ADM001',
  email: 'admin@acme.test',
  role: { id: 1, name: 'ADMIN', isSystem: true },
  isTracked: false,
};

describe('UsersPage (Admin only)', () => {
  it('manages accounts and deactivates with confirmation', async () => {
    const spies = mockApi({
      'GET /users': () => [KARAN],
      'PATCH /users/u-karan/status': (b) => ({ ...KARAN, ...(b as object) }),
    });
    const user = userEvent.setup();
    renderWithApp(<UsersPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/users' });
    expect(await screen.findByRole('button', { name: /Add employee/ })).toBeInTheDocument();
    await user.click(
      (await screen.findAllByRole('button', { name: 'Deactivate Karan Patel' }))[0] as HTMLElement,
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/history is kept/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() =>
      expect(spies.patch).toHaveBeenCalledWith('/users/u-karan/status', { isActive: false }),
    );
  });

  it('shows linked accounts, and balances only for employee accounts', async () => {
    mockApi({ 'GET /users': () => [HR_STAFF, PRIYA_EMP] });
    renderWithApp(<UsersPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/users' });
    expect((await screen.findAllByText('Own leave via priya@acme.test')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Employee account of hr@acme.test').length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('button', { name: 'Balances of Priya Sharma' }).length,
    ).toBeGreaterThan(0);
    // the staff account gets "Linked account", not "Balances"
    const staffRow = screen
      .getAllByText('hr@acme.test', { exact: false })[0]
      ?.closest('tr') as HTMLElement;
    expect(
      within(staffRow).getByRole('button', { name: 'Linked account of Priya Sharma' }),
    ).toBeInTheDocument();
    expect(within(staffRow).queryByRole('button', { name: /Balances/ })).not.toBeInTheDocument();
  });

  it('links a staff account to a free employee account', async () => {
    const admin2 = { ...ME_ADMIN, id: 'u-adm2', name: 'Aarav Mehta', email: 'aarav@acme.test' };
    const aaravEmp = {
      ...KARAN,
      id: 'u-aarav-emp',
      name: 'Aarav Mehta',
      email: 'aarav.emp@acme.test',
    };
    const spies = mockApi({
      'GET /users': () => [admin2, aaravEmp, PRIYA_EMP, HR_STAFF],
      'PATCH /users/u-adm2/linked-account': (b) => ({
        ...admin2,
        linkedAccount: {
          id: 'u-aarav-emp',
          name: 'Aarav Mehta',
          email: 'aarav.emp@acme.test',
          isActive: true,
        },
        ...(b as object),
      }),
    });
    const user = userEvent.setup();
    renderWithApp(<UsersPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/users' });
    await user.click(
      (
        await screen.findAllByRole('button', { name: 'Linked account of Aarav Mehta' })
      )[0] as HTMLElement,
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox'));
    // Priya's employee account is already linked from hr@: not offered
    expect(screen.queryByRole('option', { name: /priya@acme.test/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: /aarav.emp@acme.test/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(spies.patch).toHaveBeenCalledWith('/users/u-adm2/linked-account', {
        linkedUserId: 'u-aarav-emp',
      }),
    );
  });

  it('shows balances read-only: no way to add or remove days, past adjustments still listed', async () => {
    const spies = mockApi({
      'GET /users/u-karan/balances': () => ({
        year: 2026,
        balances: [
          {
            id: 7,
            leaveTypeId: 2,
            leaveType: 'Casual',
            leaveTypeActive: true,
            year: 2026,
            allocated: 10,
            carriedForward: 0,
            used: 1,
            pending: 0,
            remaining: 9,
            adjustments: [
              {
                id: 'adj-1',
                delta: 1.5,
                reason: 'Worked on a holiday',
                createdAt: '2026-11-20T10:00:00Z',
                changedBy: 'Aarav Mehta',
              },
            ],
          },
        ],
      }),
      'GET /users': () => [KARAN],
    });
    const user = userEvent.setup();
    renderWithApp(<UsersPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/users' });
    await user.click(
      (await screen.findAllByRole('button', { name: 'Balances of Karan Patel' }))[0] as HTMLElement,
    );
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Casual')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Allocated');
    expect(within(dialog).queryByRole('button', { name: /Adjust/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Days (+/-)')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Reason')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Show history/ }));
    expect(dialog).toHaveTextContent('Worked on a holiday');
    expect(spies.post).not.toHaveBeenCalled();
  });

  it('hides the Balances button from someone who cannot manage users', async () => {
    mockApi({ 'GET /users': () => [KARAN] });
    renderWithApp(<UsersPage />, {
      user: makeUser(['dashboard.view', 'roles.manage'], 'CUSTOM'),
      path: '/admin/users',
    });
    await screen.findAllByText('Karan Patel');
    expect(
      screen.queryByRole('button', { name: 'Balances of Karan Patel' }),
    ).not.toBeInTheDocument();
  });
});

describe('RolesPage', () => {
  const routes = () => ({
    'GET /roles': () => ROLES,
    'GET /permissions': () => [
      { key: 'dashboard.view', description: 'View the dashboard' },
      { key: 'leave.apply', description: 'Apply for leave' },
      { key: 'approvals.manage', description: 'Approve requests' },
    ],
    'GET /users': () => [KARAN, ME_ADMIN],
    'POST /roles': (b?: unknown) => ({
      id: 9,
      isSystem: false,
      userCount: 0,
      description: null,
      ...(b as object),
    }),
  });

  it('creates a role with the chosen permissions; system roles are read-only', async () => {
    const spies = mockApi(routes());
    const user = userEvent.setup();
    renderWithApp(<RolesPage />, { user: makeUser(ADMIN, 'ADMIN') });
    await screen.findByText('7 users · 4 permissions');
    expect(screen.queryByRole('button', { name: 'Edit HR' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Never applies for leave/)).toHaveLength(2); // HR and ADMIN

    await user.click(screen.getByRole('button', { name: /New role/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Name/), 'TEAM_LEAD');
    await user.click(within(dialog).getByRole('checkbox', { name: /approvals.manage/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save role' }));
    await waitFor(() =>
      expect(spies.post).toHaveBeenCalledWith('/roles', {
        name: 'TEAM_LEAD',
        permissions: ['approvals.manage'],
      }),
    );
  });

  it('refuses leave.apply for a role named HR or ADMIN', async () => {
    mockApi(routes());
    const user = userEvent.setup();
    renderWithApp(<RolesPage />, { user: makeUser(ADMIN, 'ADMIN') });
    await user.click(await screen.findByRole('button', { name: /New role/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Name/), 'hr');
    await user.click(within(dialog).getByRole('checkbox', { name: /leave.apply/ }));
    expect(
      within(dialog).getByText('HR and ADMIN can never be granted leave.apply.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save role' })).toBeDisabled();
  });

  it('blocks removing your own Admin role', async () => {
    mockApi(routes());
    const user = userEvent.setup();
    renderWithApp(<RolesPage />, { user: makeUser(ADMIN, 'ADMIN') });
    await screen.findByText('7 users · 4 permissions');
    await user.click(screen.getByRole('combobox', { name: 'User' }));
    await user.click(await screen.findByRole('option', { name: /Rohan Verma/ }));
    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    await user.click(await screen.findByRole('option', { name: 'HR' }));
    expect(screen.getByText('You cannot remove your own Admin role.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save role/ })).toBeDisabled();
  });
});

describe('SettingsPage', () => {
  function setup() {
    return mockApi({
      'GET /settings': () => SETTINGS,
      'GET /roles': () => ROLES,
      'GET /leave-types': () => LEAVE_TYPES,
      'GET /rollover/status': () => ({ fromYear: 2025, toYear: 2026, done: null }),
      'POST /rollover/preview': () => ({
        fromYear: 2025,
        toYear: 2026,
        targetLeaveType: 'Casual',
        minDays: 0,
        maxDays: 5,
        carryTypes: ['Sick', 'Casual'],
        rows: [
          {
            userId: 'u-karan',
            empCode: 'EMP005',
            name: 'Karan Patel',
            department: 'Finance',
            unusedByType: [
              { leaveType: 'Sick', unused: 6 },
              { leaveType: 'Casual', unused: 7 },
            ],
            unused: 13,
            carried: 5,
            lapsed: 8,
          },
        ],
        totals: { employees: 1, unused: 13, carried: 5, lapsed: 8 },
        done: null,
        warnings: [],
      }),
      'POST /rollover/run': () => ({
        fromYear: 2025,
        toYear: 2026,
        targetLeaveType: 'Casual',
        minDays: 0,
        maxDays: 5,
        carryTypes: ['Sick', 'Casual'],
        rows: [],
        totals: { employees: 1, unused: 13, carried: 5, lapsed: 8 },
        done: {
          at: '2026-01-02T00:00:00Z',
          byName: 'Aarav',
          trigger: 'manual',
          employees: 1,
          carried: 5,
          lapsed: 8,
        },
        warnings: [],
      }),
      'PATCH /settings/': () => ({}),
      'POST /settings/reset': () => SETTINGS,
    });
  }
  const section = (title: string) =>
    screen.getByRole('heading', { name: title }).closest('[data-slot="card"]') as HTMLElement;

  it('saves weekend days, and the WFH limit and mode', async () => {
    const spies = setup();
    const user = userEvent.setup();
    renderWithApp(<SettingsPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/settings' });
    await user.click(await screen.findByRole('checkbox', { name: 'Friday' }));
    await user.click(within(section('Working week')).getByRole('button', { name: /Save/ }));
    await waitFor(() =>
      expect(spies.patch).toHaveBeenCalledWith('/settings/weekendDays', { value: [0, 5, 6] }),
    );

    const wfh = section('Work from home');
    await user.click(within(wfh).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Block' }));
    await user.clear(within(wfh).getByLabelText('WFH days per month'));
    await user.type(within(wfh).getByLabelText('WFH days per month'), '3');
    await user.click(within(wfh).getByRole('button', { name: /Save/ }));
    await waitFor(() => {
      expect(spies.patch).toHaveBeenCalledWith('/settings/wfhLimitMode', { value: 'BLOCK' });
      expect(spies.patch).toHaveBeenCalledWith('/settings/wfhMonthlyLimit', { value: 3 });
    });
  });

  it('validates and saves carry-forward limits', async () => {
    const spies = setup();
    const user = userEvent.setup();
    renderWithApp(<SettingsPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/settings' });
    const cf = await waitFor(() => section('Carry forward'));
    await user.clear(within(cf).getByLabelText('Minimum days'));
    await user.type(within(cf).getByLabelText('Minimum days'), '6');
    expect(within(cf).getByText('The minimum cannot be more than the maximum')).toBeInTheDocument();
    await user.clear(within(cf).getByLabelText('Maximum days'));
    await user.type(within(cf).getByLabelText('Maximum days'), '8');
    await user.click(within(cf).getByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(spies.patch).toHaveBeenCalledTimes(2));
    // a larger maximum is saved before the minimum, so the API never sees min > max
    expect(spies.patch.mock.calls.map((c) => c[0])).toEqual([
      '/settings/carryForwardMaxDays',
      '/settings/carryForwardMinDays',
    ]);
  });

  it('previews the rollover (dry run) before it can be run', async () => {
    const spies = setup();
    const user = userEvent.setup();
    renderWithApp(<SettingsPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/settings' });
    const run = await screen.findByRole('button', { name: /Run rollover/ });
    expect(run).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Preview \(dry run\)/ }));
    expect(await screen.findByText('Karan Patel')).toBeInTheDocument();
    expect(spies.post).toHaveBeenCalledWith('/rollover/preview', {});
    await user.click(screen.getByRole('button', { name: /Run rollover/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('5 day(s) will be credited to Casual 2026');
    await user.click(within(dialog).getByRole('button', { name: 'Run rollover' }));
    await waitFor(() =>
      expect(spies.post).toHaveBeenCalledWith('/rollover/run', { fromYear: 2025 }),
    );
  });

  it('edits approval routing per requester group and the sole-Admin fallback', async () => {
    const spies = setup();
    const user = userEvent.setup();
    renderWithApp(<SettingsPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/settings' });
    await user.click(
      await screen.findByRole('checkbox', { name: "HR can decide Admins' own leave" }),
    );
    await user.click(screen.getByRole('switch', { name: 'Sole-Admin fallback' }));
    await user.click(within(section('Approval routing')).getByRole('button', { name: /Save/ }));
    await waitFor(() => {
      expect(spies.patch).toHaveBeenCalledWith('/settings/approvalRouting', {
        value: { EMPLOYEE: ['HR', 'ADMIN'], LINKED_HR: ['ADMIN'], LINKED_ADMIN: ['ADMIN', 'HR'] },
      });
      expect(spies.patch).toHaveBeenCalledWith('/settings/allowSoleAdminSelfApproval', {
        value: false,
      });
    });
  });

  it('saves presence visibility and dashboard alert thresholds', async () => {
    const spies = setup();
    const user = userEvent.setup();
    renderWithApp(<SettingsPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/settings' });
    const presence = await waitFor(() => section('Presence visibility'));
    await user.click(within(presence).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Today and future dates' }));
    await user.click(within(presence).getByRole('button', { name: /Save/ }));
    await waitFor(() =>
      expect(spies.patch).toHaveBeenCalledWith('/settings/employeePresenceVisibility', {
        value: 'TODAY_AND_FUTURE',
      }),
    );
    const alerts = section('Dashboard alerts');
    await user.clear(within(alerts).getByLabelText(/Busy day/));
    await user.type(within(alerts).getByLabelText(/Busy day/), '40');
    await user.click(within(alerts).getByRole('button', { name: /Save/ }));
    await waitFor(() =>
      expect(spies.patch).toHaveBeenCalledWith('/settings/hotspotThresholdPercent', { value: 40 }),
    );
  });

  it('resets to defaults after confirmation', async () => {
    const spies = setup();
    const user = userEvent.setup();
    renderWithApp(<SettingsPage />, { user: makeUser(ADMIN, 'ADMIN'), path: '/admin/settings' });
    await user.click(await screen.findByRole('button', { name: /Reset to defaults/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /Reset/ }),
    );
    await waitFor(() => expect(spies.post).toHaveBeenCalledWith('/settings/reset'));
  });
});
