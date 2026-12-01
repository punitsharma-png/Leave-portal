import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import { ApplyPage } from '@/features/apply/ApplyPage';
import type { ApprovalPlanItem, MyPlanView, PlanPreview, PlanView } from '@/lib/types';
import { EMPLOYEE, HR, LEAVE_TYPES, SETTINGS } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { router } from '@/test/navigation';
import { makeUser, renderWithApp } from '@/test/render';
import { toDraft } from './api';
import { countdown, segmentChip, segmentDates, totalsLine } from './format';
import { MyPlans } from './MyPlans';
import { PlanApprovalCard } from './PlanApprovalCard';
import { PlanSummary } from './PlanBuilder';

afterEach(() => vi.restoreAllMocks());

const casual = { id: 2, name: 'Casual' };
const PLAN: PlanView = {
  id: '22222222-2222-4222-8222-222222222222',
  status: 'PENDING',
  reason: 'Family visit',
  startDate: '2026-12-07',
  endDate: '2026-12-11',
  submittedAt: '2026-11-30T05:00:00.000Z',
  autoApproveAt: new Date(Date.now() + 26 * 3_600_000).toISOString(),
  decidedAt: null,
  autoApproved: false,
  decisionNote: null,
  autoApproveSkippedReason: null,
  employee: {
    id: 'u-karan',
    empCode: 'EMP005',
    name: 'Karan Patel',
    department: 'Finance',
    designation: null,
  },
  decidedBy: null,
  segments: [
    {
      id: 's1',
      type: 'LEAVE',
      leaveType: casual,
      startDate: '2026-12-07',
      endDate: '2026-12-08',
      isHalfDay: false,
      halfDaySession: null,
      totalDays: 2,
      status: 'PENDING',
      overBalance: false,
      exceedsWfhLimit: false,
    },
    {
      id: 's2',
      type: 'WFH',
      leaveType: null,
      startDate: '2026-12-09',
      endDate: '2026-12-10',
      isHalfDay: false,
      halfDaySession: null,
      totalDays: 2,
      status: 'PENDING',
      overBalance: false,
      exceedsWfhLimit: true,
    },
  ],
  totals: { leave: [{ leaveTypeId: 2, name: 'Casual', days: 2 }], wfhDays: 2, totalDays: 4 },
  warnings: { overBalance: false, exceedsWfhLimit: true },
};

describe('plan formatting', () => {
  it('formats segments, totals and the countdown', () => {
    expect(segmentDates(PLAN.segments[0] as PlanView['segments'][number])).toBe(
      'Mon 7 – Tue 8 Dec',
    );
    expect(segmentChip(PLAN.segments[0] as PlanView['segments'][number])).toBe(
      'Mon 7 – Tue 8 Dec Leave (Casual)',
    );
    expect(totalsLine(PLAN.totals)).toBe('Casual 2 days · WFH 2 days');
    const now = new Date('2026-12-01T10:00:00Z');
    expect(countdown('2026-12-02T13:00:00Z', now)).toBe('in 1 day 3 h');
    expect(countdown('2026-12-01T10:45:00Z', now)).toBe('in 45 min');
    expect(countdown('2026-12-01T09:00:00Z', now)).toBe('any moment now');
  });

  it('sends only Leave / WFH days inside the range', () => {
    expect(
      toDraft(
        '2026-12-07',
        '2026-12-09',
        {
          '2026-12-09': { action: 'WFH' },
          '2026-12-07': { action: 'LEAVE', leaveTypeId: 2, halfDay: 'FIRST_HALF' },
          '2026-12-08': { action: 'OFFICE' },
          '2026-12-20': { action: 'WFH' },
        },
        '  Trip  ',
      ),
    ).toEqual({
      startDate: '2026-12-07',
      endDate: '2026-12-09',
      reason: 'Trip',
      days: [
        { date: '2026-12-07', action: 'LEAVE', leaveTypeId: 2, halfDay: 'FIRST_HALF' },
        { date: '2026-12-09', action: 'WFH' },
      ],
    });
  });
});

describe('PlanSummary', () => {
  const preview: PlanPreview = {
    days: [],
    segments: PLAN.segments.map(({ id: _id, status: _s, ...rest }) => rest),
    totals: PLAN.totals,
    balances: [
      { leaveTypeId: 2, name: 'Casual', year: 2026, remaining: 1, requested: 2, after: -1 },
    ],
    wfhByMonth: [{ month: '2026-12', existing: 1, planned: 2, total: 3, limit: 2, exceeds: true }],
    issues: [
      {
        code: 'INSUFFICIENT_BALANCE',
        severity: 'error',
        message: 'Not enough Casual leave',
        segment: null,
      },
      { code: 'WFH_LIMIT', severity: 'warning', message: 'over limit', segment: null },
    ],
    canSubmit: false,
    autoApproveAt: '2026-12-02T05:00:00.000Z',
    autoApproveWorkingDays: 2,
  };

  it('shows chips, the balance after, the WFH warning, problems and the auto-approval note', () => {
    render(<PlanSummary preview={preview} workingDays={2} />);
    const chips = screen.getByRole('list', { name: 'Segments' });
    expect(within(chips).getByText('Mon 7 – Tue 8 Dec Leave (Casual)')).toBeInTheDocument();
    expect(screen.getByText('-1 of 1 left')).toHaveClass('text-primary');
    expect(screen.getByRole('note')).toHaveTextContent(
      'December: 3 WFH days (limit 2). You can still submit',
    );
    expect(
      within(screen.getByRole('list', { name: 'Problems' })).getByText('Not enough Casual leave'),
    ).toBeInTheDocument();
    expect(screen.getByText(/approved automatically on/)).toHaveTextContent(
      /within 2 working days/,
    );
  });
});

describe('PlanApprovalCard', () => {
  const item: ApprovalPlanItem = { ...PLAN, kind: 'PLAN', selfApproval: false };
  const hr = makeUser(HR, 'HR');

  it('shows the timeline, warnings and countdown; Approve all posts to the plan', async () => {
    const spies = mockApi({
      [`POST /leave-plans/${PLAN.id}/approve`]: () => ({ ...PLAN, status: 'APPROVED' }),
    });
    renderWithApp(
      <ul>
        <PlanApprovalCard item={item} />
      </ul>,
      { user: hr },
    );
    expect(screen.getByText('Planned leave')).toBeInTheDocument();
    expect(screen.getByText('Over the monthly WFH limit')).toBeInTheDocument();
    expect(screen.getByText(/Approves automatically in 1 day/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Approve all/ }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Approve all/ }),
    );
    expect(spies.post).toHaveBeenCalledWith(`/leave-plans/${PLAN.id}/approve`, {});
  });

  it('Reject all needs a comment', async () => {
    const spies = mockApi({
      [`POST /leave-plans/${PLAN.id}/reject`]: () => ({ ...PLAN, status: 'REJECTED' }),
    });
    renderWithApp(
      <ul>
        <PlanApprovalCard item={item} />
      </ul>,
      { user: hr },
    );
    await userEvent.click(screen.getByRole('button', { name: /Reject all/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Reject all/ }));
    expect(within(dialog).getByText('A comment is required')).toBeInTheDocument();
    expect(spies.post).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText(/Comment/), 'Audit week');
    await userEvent.click(within(dialog).getByRole('button', { name: /Reject all/ }));
    expect(spies.post).toHaveBeenCalledWith(`/leave-plans/${PLAN.id}/reject`, {
      comment: 'Audit week',
    });
  });

  it('follows the setting: no auto-approval countdown when an Admin switched it off', async () => {
    mockApi({ 'GET /settings': () => ({ ...SETTINGS, plannedLeaveAutoApproveEnabled: false }) });
    renderWithApp(
      <ul>
        <PlanApprovalCard item={item} />
      </ul>,
      { user: hr },
    );
    expect(await screen.findByText('Planned leave')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText(/Approves automatically/)).not.toBeInTheDocument(),
    );
  });

  it('explains a skipped auto-approval', () => {
    mockApi({});
    renderWithApp(
      <ul>
        <PlanApprovalCard item={{ ...item, autoApproveSkippedReason: 'Not enough Casual leave' }} />
      </ul>,
      { user: hr },
    );
    expect(screen.getByText(/Auto-approval skipped/)).toBeInTheDocument();
  });
});

describe('MyPlans', () => {
  it('lists plans and cancels a pending one', async () => {
    const mine: MyPlanView[] = [{ ...PLAN, canCancel: true }];
    const spies = mockApi({
      'GET /leave-plans/mine': () => mine,
      [`POST /leave-plans/${PLAN.id}/cancel`]: () => ({ ...PLAN, status: 'CANCELLED' }),
    });
    renderWithApp(<MyPlans />, { user: makeUser(EMPLOYEE) });
    expect(
      await screen.findByText('Casual 2 days · WFH 2 days', { exact: false }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Cancel plan/ }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Cancel plan/ }),
    );
    expect(spies.post).toHaveBeenCalledWith(`/leave-plans/${PLAN.id}/cancel`, {});
  });
});

describe('Apply page tabs', () => {
  const routes = (plannedLeaveEnabled: boolean) => ({
    'GET /settings': () => ({ ...SETTINGS, plannedLeaveEnabled }),
    'GET /leave-types': () => LEAVE_TYPES,
    'GET /requests/mine': () => [],
    'GET /leave-plans/mine': () => [],
    'GET /calendar': () => ({ month: '2026-12', days: [] }),
    'GET /holidays': () => [],
    'GET /dashboard': () => ({}),
  });

  it('offers Planned leave next to the single request form', async () => {
    mockApi(routes(true));
    renderWithApp(<ApplyPage />, { user: makeUser(EMPLOYEE), path: '/apply' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Planned leave' }));
    expect(router.replace).toHaveBeenCalledWith('/apply?tab=plan', { scroll: false });
  });

  it('shows the plan builder for ?tab=plan, and hides the tab when switched off', async () => {
    mockApi(routes(true));
    const { unmount } = renderWithApp(<ApplyPage />, {
      user: makeUser(EMPLOYEE),
      path: '/apply?tab=plan',
    });
    expect(await screen.findByText('Pick the dates of your plan')).toBeInTheDocument();
    unmount();
    mockApi(routes(false));
    renderWithApp(<ApplyPage />, { user: makeUser(EMPLOYEE), path: '/apply?tab=plan' });
    await screen.findByText('Apply leave / WFH');
    expect(screen.queryByRole('tab', { name: 'Planned leave' })).not.toBeInTheDocument();
  });
});
