import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { format, parseISO } from 'date-fns';
import { afterEach, vi } from 'vitest';
import { TeamCalendar } from '@/features/calendar/TeamCalendar';
import { api } from '@/lib/api';
import type { CalendarDay, CalendarMonth } from '@/lib/types';
import { EMPLOYEE, HR } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { DashboardPage } from './DashboardPage';
import { EmployeeDashboard } from './EmployeeDashboard';
import { PresencePanel } from './PresencePanel';
import type { DashboardSummary, Presence } from './types';

const MONTH = format(new Date(), 'yyyy-MM');
const [Y, M] = MONTH.split('-').map(Number);
const HIDDEN = "Colleagues' availability is visible for today only.";

function monthFixture(): CalendarMonth {
  const last = new Date(Y, M, 0).getDate();
  const days: CalendarDay[] = Array.from({ length: last }, (_, i) => {
    const d = new Date(Y, M - 1, i + 1);
    const weekday = d.getDay();
    return {
      date: format(d, 'yyyy-MM-dd'),
      weekday,
      isWeekend: weekday === 0 || weekday === 6,
      isToday: false,
      holiday: null,
      entries: [],
      othersHidden: false,
    };
  });
  const working = days.filter((d) => !d.isWeekend);
  working[0].holiday = { id: 1, name: 'Founders Day' };
  working[1].isToday = true;
  working[1].entries = [
    {
      requestId: 'r1',
      user: { id: 'u-1', name: 'Rohan Verma', empCode: 'EMP001', department: 'Engineering' },
      type: 'LEAVE',
      leaveType: 'Casual',
      isHalfDay: false,
      halfDaySession: null,
      isMine: true,
    },
    {
      requestId: 'r2',
      user: { id: 'u-2', name: 'Meera Nair', empCode: 'EMP006', department: 'Engineering' },
      type: 'WFH',
      leaveType: null,
      isHalfDay: true,
      halfDaySession: 'SECOND_HALF',
      isMine: false,
    },
  ];
  // a later date the employee may not see: only their own entry comes back
  working[2].othersHidden = true;
  working[2].entries = [
    {
      requestId: 'r3',
      user: { id: 'u-1', name: 'Rohan Verma', empCode: 'EMP001', department: 'Engineering' },
      type: 'WFH',
      leaveType: null,
      isHalfDay: true,
      halfDaySession: 'FIRST_HALF',
      isMine: true,
    },
  ];
  return {
    month: MONTH,
    today: working[1].date,
    weekendDays: [0, 6],
    days,
    hiddenNotice: HIDDEN,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('TeamCalendar', () => {
  it('greys out weekends (not clickable), marks holidays and my leave', async () => {
    const fixture = monthFixture();
    vi.spyOn(api, 'get').mockResolvedValue({ data: fixture });
    renderWithApp(<TeamCalendar />, { user: makeUser(EMPLOYEE) });

    const grid = await screen.findByRole('grid');
    const weekend = fixture.days.find((d) => d.isWeekend);
    if (!weekend) throw new Error('fixture has no weekend');
    const weekendCell = within(grid).getByLabelText(
      `${format(parseISO(weekend.date), 'EEEE, d MMMM yyyy')}, weekend`,
    );
    expect(weekendCell).toHaveAttribute('aria-disabled', 'true');
    expect(weekendCell.tagName).toBe('DIV');
    expect(within(grid).getByRole('button', { name: /holiday: Founders Day/ })).toBeInTheDocument();
    expect(
      within(grid).getByRole('button', { name: /today, you: Casual leave, 1 other person away/ }),
    ).toBeInTheDocument();
  });

  it('shows who is away on a day when it is tapped', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: monthFixture() });
    const user = userEvent.setup();
    renderWithApp(<TeamCalendar />, { user: makeUser(EMPLOYEE) });
    await user.click(await screen.findByRole('button', { name: /you: Casual leave/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/On leave \(1\)/)).toBeInTheDocument();
    expect(within(dialog).getByText('Meera Nair')).toBeInTheDocument();
    expect(within(dialog).getByText(/PM/)).toBeInTheDocument();
  });

  it('says colleagues are hidden on dates the viewer may not see', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: monthFixture() });
    const user = userEvent.setup();
    renderWithApp(<TeamCalendar />, { user: makeUser(EMPLOYEE) });
    await user.click(await screen.findByRole('button', { name: /you: WFH \(AM\)/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(HIDDEN)).toBeInTheDocument();
    expect(within(dialog).queryByText('Everyone is in office.')).not.toBeInTheDocument();
  });

  it('moves focus with the arrow keys, skipping weekends', async () => {
    const fixture = monthFixture();
    vi.spyOn(api, 'get').mockResolvedValue({ data: fixture });
    const user = userEvent.setup();
    renderWithApp(<TeamCalendar />, { user: makeUser(EMPLOYEE) });
    const working = fixture.days.filter((d) => !d.isWeekend);
    const friday = working.find((d, i) => d.weekday === 5 && working[i + 1]);
    if (!friday) throw new Error('fixture has no Friday');
    const next = working[working.indexOf(friday) + 1];
    const fridayButton = await screen.findByRole('button', {
      name: new RegExp(format(parseISO(friday.date), 'EEEE, d MMMM')),
    });
    fridayButton.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toHaveAccessibleName(
      new RegExp(format(parseISO(next.date), 'EEEE, d MMMM')),
    );
  });
});

const PRESENCE: Presence = {
  date: '2026-11-27',
  status: 'WORKING',
  holiday: null,
  inOffice: [
    { id: '1', name: 'Sneha Reddy', empCode: 'EMP004', department: 'Marketing', designation: null },
    { id: '2', name: 'Karan Patel', empCode: 'EMP005', department: 'Finance', designation: null },
  ],
  wfh: [
    {
      id: '3',
      name: 'Meera Nair',
      empCode: 'EMP006',
      department: 'Engineering',
      designation: null,
      isHalfDay: false,
    },
  ],
  onLeave: [
    {
      id: '4',
      name: 'Vikram Singh',
      empCode: 'EMP003',
      department: 'Sales',
      designation: null,
      leaveType: 'Sick',
      isHalfDay: true,
      halfDaySession: 'FIRST_HALF',
    },
  ],
  departments: ['Engineering', 'Finance', 'Marketing', 'Sales'],
  headcount: 4,
  requestedDate: null,
  fellBack: false,
  notice: null,
};

describe('PresencePanel', () => {
  it('lists people per tab with counts, AM/PM tags, search and department filter', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: PRESENCE });
    const user = userEvent.setup();
    renderWithApp(<PresencePanel />, { user: makeUser(EMPLOYEE) });

    expect(await screen.findByRole('tab', { name: /In office \(2\)/ })).toBeInTheDocument();
    expect(screen.getByText('Sneha Reddy')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search people'), 'karan');
    expect(screen.queryByText('Sneha Reddy')).not.toBeInTheDocument();
    expect(screen.getByText('Karan Patel')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Search people'));

    await user.click(screen.getByRole('combobox', { name: 'Filter by department' }));
    await user.click(await screen.findByRole('option', { name: 'Marketing' }));
    expect(screen.getByText('Sneha Reddy')).toBeInTheDocument();
    expect(screen.queryByText('Karan Patel')).not.toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Filter by department' }));
    await user.click(await screen.findByRole('option', { name: 'All departments' }));
    await user.click(screen.getByRole('tab', { name: /On leave \(1\)/ }));
    expect(screen.getByText('Vikram Singh')).toBeInTheDocument();
    expect(screen.getByText('AM')).toBeInTheDocument();
    expect(screen.getByText('Sick')).toBeInTheDocument();
  });

  it('shows Weekend / Holiday instead of lists', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { ...PRESENCE, status: 'HOLIDAY', holiday: 'Christmas Day' },
    });
    renderWithApp(<PresencePanel />, { user: makeUser(EMPLOYEE) });
    expect(await screen.findByText('Holiday: Christmas Day')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });
});

const SUMMARY: DashboardSummary = {
  today: '2026-11-27',
  year: 2026,
  month: '2026-11',
  balances: [
    {
      leaveTypeId: 1,
      name: 'Sick',
      isPaid: true,
      allocated: 10,
      carriedForward: 0,
      used: 2,
      pending: 0,
      remaining: 8,
    },
    {
      leaveTypeId: 2,
      name: 'Casual',
      isPaid: true,
      allocated: 10,
      carriedForward: 3,
      used: 1,
      pending: 0,
      remaining: 12,
    },
  ],
  paid: { total: 23, used: 3, pending: 0, remaining: 20 },
  totalRemaining: 20,
  unpaidTaken: [{ leaveTypeId: 3, name: 'Unpaid', days: 2 }],
  wfhThisMonth: 2,
  wfhPendingThisMonth: 0,
  wfhMonthlyLimit: 2,
  wfhLimitMode: 'WARN',
  wfhAtLimit: true,
};

function dashboardRoutes(summary: DashboardSummary = SUMMARY) {
  return {
    'GET /dashboard/summary': () => summary,
    'GET /dashboard/presence': () => PRESENCE,
    'GET /calendar': () => monthFixture(),
  };
}

describe('EmployeeDashboard', () => {
  it('shows Sick / Casual (with carried forward), total paid, Unpaid taken and WFH vs the limit', async () => {
    mockApi(dashboardRoutes());
    renderWithApp(<EmployeeDashboard />, { user: makeUser(EMPLOYEE) });
    const summary = await screen.findByRole('region', { name: 'Summary' });
    expect(await within(summary).findByText('Sick leave')).toBeInTheDocument();
    expect(within(summary).getByText('+3 carried forward')).toBeInTheDocument();
    expect(within(summary).getByText('Total paid leave')).toBeInTheDocument();
    expect(within(summary).getByText('of 23 remaining')).toBeInTheDocument();
    expect(within(summary).getByText('Unpaid leave taken')).toBeInTheDocument();
    expect(within(summary).getByText('days in 2026')).toBeInTheDocument();
    expect(within(summary).getByText('WFH this month')).toBeInTheDocument();
    expect(within(summary).getByText('of 2')).toBeInTheDocument();
    // amber at the limit, with words (not colour alone)
    expect(within(summary).getByText('Next WFH request will show a warning')).toBeInTheDocument();
    expect(within(summary).queryByText(/Paid leave$/)).not.toBeInTheDocument();
  });

  it('has no WFH warning below the limit, and a paid-leave donut with a table view', async () => {
    mockApi(dashboardRoutes({ ...SUMMARY, wfhThisMonth: 1, wfhAtLimit: false }));
    renderWithApp(<EmployeeDashboard />, { user: makeUser(EMPLOYEE) });
    await screen.findByText('Total paid leave');
    expect(screen.queryByText('Next WFH request will show a warning')).not.toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Paid leave breakdown' });
    expect(within(table).getByText('Sick used')).toBeInTheDocument();
    expect(within(table).getByText('Casual used')).toBeInTheDocument();
    expect(within(table).getByText('Remaining')).toBeInTheDocument();
    expect(within(table).getByText('20 days')).toBeInTheDocument();
  });
});

describe('DashboardPage', () => {
  it('gives staff (dashboard.insights) the staff dashboard: no balance cards', async () => {
    mockApi({
      ...dashboardRoutes(),
      'GET /dashboard/staff': () => ({}),
    });
    renderWithApp(<DashboardPage />, { user: makeUser(HR, 'HR') });
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByText('Total paid leave')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Apply leave/ })).not.toBeInTheDocument();
  });
});
