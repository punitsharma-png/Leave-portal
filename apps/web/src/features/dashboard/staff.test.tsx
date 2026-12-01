import { screen, within } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { ADMIN, HR, LEAVE_TYPES } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { describeActivity } from './ActivityFeed';
import { StaffDashboard } from './StaffDashboard';
import type { ActivityItem, AttentionItem, TodayCounts, Trend, WhosOut } from './staff-types';
import { rangeFor } from './TrendChart';

afterEach(() => vi.restoreAllMocks());

const TODAY: TodayCounts = {
  date: '2026-11-27',
  status: 'WORKING',
  holiday: null,
  headcount: 7,
  pendingApprovals: 5,
  wfhToday: 2,
  onLeaveToday: 2,
  inOfficeToday: 3,
  links: {
    pendingApprovals: { path: '/approvals', query: { status: 'PENDING' } },
    wfhToday: { path: '/presence', query: { date: 'today', status: 'WFH' } },
    onLeaveToday: { path: '/presence', query: { date: 'today', status: 'LEAVE' } },
    inOfficeToday: { path: '/presence', query: { date: 'today', status: 'IN_OFFICE' } },
  },
};
const ATTENTION: AttentionItem[] = [
  {
    kind: 'OLD_PENDING',
    severity: 'warning',
    title: 'Sneha Reddy: Casual leave pending 4 days',
    detail: '2026-12-07 to 2026-12-11 · submitted 2026-11-23',
    link: { path: '/approvals', query: { status: 'PENDING', id: 'r-1' } },
  },
  {
    kind: 'WFH_LIMIT',
    severity: 'warning',
    title: '1 pending request over the monthly WFH limit',
    detail: 'Allowed, but check before approving',
    link: { path: '/approvals', query: { status: 'PENDING', flag: 'WFH_LIMIT' } },
  },
];
const WHOS_OUT: WhosOut = {
  date: '2026-11-27',
  status: 'WORKING',
  holiday: null,
  onLeave: [
    {
      id: 'v',
      name: 'Vikram Singh',
      empCode: 'EMP003',
      department: 'Sales',
      designation: null,
      leaveType: 'Sick',
      isHalfDay: true,
      halfDaySession: 'FIRST_HALF',
    },
  ],
  wfh: [
    {
      id: 'm',
      name: 'Meera Nair',
      empCode: 'EMP006',
      department: 'Engineering',
      designation: null,
      isHalfDay: false,
    },
  ],
  next7: Array.from({ length: 7 }, (_, i) => {
    const date = `2026-11-${String(28 + i > 30 ? 28 + i - 30 : 28 + i).padStart(2, '0')}`;
    const iso = 28 + i > 30 ? `2026-12-${String(28 + i - 30).padStart(2, '0')}` : date;
    return {
      date: iso,
      status: i < 2 ? ('WEEKEND' as const) : ('WORKING' as const),
      holiday: null,
      away: i < 2 ? 0 : 2,
      onLeave: i < 2 ? 0 : 1,
      wfh: i < 2 ? 0 : 1,
      link: { path: '/presence', query: { date: iso } },
    };
  }),
};
const TREND: Trend = {
  from: '2026-06',
  to: '2026-11',
  series: ['Sick', 'Casual', 'Unpaid', 'WFH'],
  months: ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((month, i) => ({
    month,
    values: { Sick: i === 2 ? 3 : 0, Casual: i, Unpaid: i === 0 ? 5 : 0, WFH: 1 },
  })),
};
const ACTIVITY: ActivityItem[] = [
  {
    id: 'a1',
    at: new Date(Date.now() - 3_600_000).toISOString(),
    action: 'request.approved',
    actor: { id: 'hr', name: 'Priya Sharma' },
    request: {
      id: 'r-9',
      employee: 'Sneha Reddy',
      type: 'WFH',
      leaveType: null,
      startDate: '2026-11-03',
      endDate: '2026-11-03',
      isHalfDay: false,
      status: 'APPROVED',
    },
    subject: null,
    link: { path: '/approvals', query: { status: 'APPROVED', id: 'r-9' } },
  },
];

function staffRoutes() {
  return {
    'GET /dashboard/staff/today': () => TODAY,
    'GET /dashboard/staff/attention': () => ATTENTION,
    'GET /dashboard/staff/whos-out': () => WHOS_OUT,
    'GET /dashboard/staff/trend': () => TREND,
    'GET /dashboard/staff/activity': () => ACTIVITY,
    'GET /leave-types': () => LEAVE_TYPES,
    'GET /calendar': () => ({
      month: '2026-11',
      today: '2026-11-27',
      weekendDays: [0, 6],
      days: [],
      hiddenNotice: '',
    }),
  };
}

describe('StaffDashboard', () => {
  it("leads with today's counts, pending approvals first, every number a link", async () => {
    mockApi(staffRoutes());
    renderWithApp(<StaffDashboard />, { user: makeUser(HR, 'HR') });
    const today = await screen.findByRole('region', { name: 'Today' });
    const links = within(today).getAllByRole('link');
    expect(links.map((l) => l.textContent?.trim())).toEqual([
      expect.stringMatching(/^Pending approvals5/),
      expect.stringMatching(/^WFH today2/),
      expect.stringMatching(/^On leave today2/),
      expect.stringMatching(/^In office today3/),
    ]);
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/approvals?status=PENDING',
      '/presence?date=today&status=WFH',
      '/presence?date=today&status=LEAVE',
      '/presence?date=today&status=IN_OFFICE',
    ]);
    // no balance cards or donut on the staff dashboard
    expect(screen.queryByText('Total paid leave')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Paid leave breakdown' })).not.toBeInTheDocument();
  });

  it('lists needs-attention items as links to the filtered lists', async () => {
    mockApi(staffRoutes());
    renderWithApp(<StaffDashboard />, { user: makeUser(ADMIN, 'ADMIN') });
    const list = await screen.findByRole('list', { name: 'Needs attention' });
    expect(
      within(list).getByRole('link', { name: /Sneha Reddy: Casual leave pending 4 days/ }),
    ).toHaveAttribute('href', '/approvals?status=PENDING&id=r-1');
    expect(within(list).getByRole('link', { name: /over the monthly WFH limit/ })).toHaveAttribute(
      'href',
      '/approvals?status=PENDING&flag=WFH_LIMIT',
    );
  });

  it("shows who's out today with AM/PM tags and a 7-day strip linking to presence", async () => {
    mockApi(staffRoutes());
    renderWithApp(<StaffDashboard />, { user: makeUser(HR, 'HR') });
    const away = await screen.findByRole('list', { name: 'Away today' });
    expect(within(away).getByText('Vikram Singh')).toBeInTheDocument();
    expect(within(away).getByText('AM')).toBeInTheDocument();
    const strip = screen.getByRole('list', { name: 'People away in the next 7 days' });
    const days = within(strip).getAllByRole('link');
    expect(days).toHaveLength(7);
    expect(days[2]).toHaveAttribute('href', `/presence?date=${WHOS_OUT.next7[2]?.date}`);
    expect(days[2]).toHaveAccessibleName(/2 away \(1 on leave, 1 WFH\)/);
    expect(days[0]).toHaveAccessibleName(/weekend/);
  });

  it('offers the trend as a table whose cells link to the approved requests of that month', async () => {
    mockApi(staffRoutes());
    renderWithApp(<StaffDashboard />, { user: makeUser(HR, 'HR') });
    const june = (await screen.findByRole('rowheader', { name: 'June 2026' })).closest('tr');
    const cells = within(june as HTMLElement).getAllByRole('cell');
    // Sick, Casual, Unpaid, WFH: June has 5 Unpaid days and 1 WFH day
    expect(within(cells[2] as HTMLElement).getByRole('link', { name: '5' })).toHaveAttribute(
      'href',
      '/approvals?status=APPROVED&from=2026-06-01&to=2026-06-30&type=LEAVE&leaveTypeId=3',
    );
    expect(within(cells[3] as HTMLElement).getByRole('link', { name: '1' })).toHaveAttribute(
      'href',
      '/approvals?status=APPROVED&from=2026-06-01&to=2026-06-30&type=WFH',
    );
    expect(within(cells[0] as HTMLElement).queryByRole('link')).not.toBeInTheDocument();
  });

  it('describes activity in plain words, each row linking to the request', async () => {
    mockApi(staffRoutes());
    renderWithApp(<StaffDashboard />, { user: makeUser(HR, 'HR') });
    const row = await screen.findByRole('link', {
      name: /Priya Sharma approved Sneha Reddy's WFH, 3 Nov 2026/,
    });
    expect(row).toHaveAttribute('href', '/approvals?status=APPROVED&id=r-9');
    expect(row).toHaveTextContent('1 hour ago');
  });
});

describe('trend helpers', () => {
  it('builds the preset ranges (default: the last 6 months)', () => {
    const now = new Date(2026, 10, 27);
    expect(rangeFor('6', now)).toEqual({ from: '2026-06', to: '2026-11' });
    expect(rangeFor('3', now)).toEqual({ from: '2026-09', to: '2026-11' });
    expect(rangeFor('12', now)).toEqual({ from: '2025-12', to: '2026-11' });
    expect(rangeFor('year', now)).toEqual({ from: '2026-01', to: '2026-11' });
  });

  it('phrases submitted vs decided activity', () => {
    const base = ACTIVITY[0] as ActivityItem;
    expect(
      describeActivity({
        ...base,
        action: 'request.submitted',
        actor: { id: 's', name: 'Sneha Reddy' },
      }),
    ).toBe('Sneha Reddy submitted WFH, 3 Nov 2026');
    expect(
      describeActivity({
        ...base,
        action: 'setting.updated',
        request: null,
        subject: 'wfhMonthlyLimit',
        actor: { id: 'a', name: 'Aarav Mehta' },
      }),
    ).toBe('Aarav Mehta changed setting wfhMonthlyLimit');
  });
});
