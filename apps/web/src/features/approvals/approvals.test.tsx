import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import type { ApprovalItem } from '@/lib/types';
import { HR } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { router } from '@/test/navigation';
import { makeUser, renderWithApp } from '@/test/render';
import { ApprovalsPage, buildQuery, wfhApproverMessage } from './ApprovalsPage';

const ITEM: ApprovalItem = {
  kind: 'REQUEST',
  id: 'req-1',
  type: 'LEAVE',
  leaveType: { id: 2, name: 'Casual', isPaid: true, hasBalance: true },
  startDate: '2026-12-07',
  endDate: '2026-12-11',
  isHalfDay: false,
  halfDaySession: null,
  totalDays: 5,
  reason: 'Vacation with family',
  status: 'PENDING',
  overBalance: true,
  exceedsWfhLimit: false,
  createdAt: '2026-11-20T10:00:00Z',
  updatedAt: '2026-11-20T10:00:00Z',
  user: {
    id: 'u-4',
    empCode: 'EMP004',
    name: 'Sneha Reddy',
    department: 'Marketing',
    designation: null,
    role: 'EMPLOYEE',
  },
  onBehalfBy: null,
  decision: null,
  balance: [{ year: 2026, remaining: 5 }],
  teamAway: {
    people: [{ name: 'Asha Rao', type: 'LEAVE', isHalfDay: false }],
    onLeave: 2,
    departmentSize: 4,
    warning: true,
  },
  selfApproval: false,
  wfhLimit: null,
};

const WFH_ITEM: ApprovalItem = {
  ...ITEM,
  id: 'req-2',
  type: 'WFH',
  leaveType: null,
  startDate: '2026-11-30',
  endDate: '2026-11-30',
  totalDays: 1,
  overBalance: false,
  exceedsWfhLimit: true,
  balance: null,
  teamAway: { people: [], onLeave: 0, departmentSize: 1, warning: false },
  wfhLimit: {
    limit: 2,
    exceeds: true,
    months: [
      {
        month: '2026-11',
        taken: 2,
        takenDates: [
          { date: '2026-11-02', isHalfDay: false },
          { date: '2026-11-03', isHalfDay: false },
        ],
        requested: 1,
        total: 3,
        limit: 2,
        exceeds: true,
      },
    ],
  },
};

afterEach(() => vi.restoreAllMocks());

const routes = (items: ApprovalItem[], extra: Record<string, (b?: unknown) => unknown> = {}) => ({
  'GET /approvals/filters': () => ({
    departments: ['Marketing'],
    leaveTypes: [
      { id: 1, name: 'Sick' },
      { id: 2, name: 'Casual' },
      { id: 3, name: 'Unpaid' },
    ],
  }),
  'GET /approvals': () => items,
  ...extra,
});

describe('ApprovalsPage', () => {
  it('shows the card context: type badge, balance, over-balance flag, teammates away', async () => {
    mockApi(routes([ITEM]));
    renderWithApp(<ApprovalsPage />, { user: makeUser(HR, 'HR'), path: '/approvals' });
    expect(await screen.findByText('Sneha Reddy')).toBeInTheDocument();
    expect(screen.getByText('Casual')).toBeInTheDocument();
    expect(screen.getByText('Over balance')).toBeInTheDocument();
    expect(screen.getByText(/Casual balance left/)).toBeInTheDocument();
    expect(screen.getByText(/Many teammates away/)).toBeInTheDocument();
  });

  it('warns the approver about the WFH limit, with the dates', async () => {
    mockApi(routes([WFH_ITEM]));
    renderWithApp(<ApprovalsPage />, { user: makeUser(HR, 'HR'), path: '/approvals' });
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent(
      'Sneha Reddy has already taken 2 WFH days in November (limit 2). This request makes it 3.',
    );
    expect(note).toHaveTextContent('Already: 2 Nov, 3 Nov');
    expect(within(note).getByLabelText('Warning')).toBeInTheDocument();
    // WARN never blocks: the Approve button is there
    expect(screen.getByRole('button', { name: /Approve/ })).toBeEnabled();
  });

  it('reads its filters from the URL (dashboard deep links) and sends them to the API', async () => {
    const spies = mockApi(routes([WFH_ITEM]));
    renderWithApp(<ApprovalsPage />, {
      user: makeUser(HR, 'HR'),
      path: '/approvals?status=PENDING&flag=WFH_LIMIT',
    });
    expect(await screen.findByText('Over the WFH limit')).toBeInTheDocument();
    await waitFor(() =>
      expect(spies.get).toHaveBeenCalledWith('/approvals?status=PENDING&flag=WFH_LIMIT'),
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Remove this filter' }));
    expect(router.replace).toHaveBeenLastCalledWith('/approvals?status=PENDING', { scroll: false });
  });

  it('keeps the tab in the URL', async () => {
    mockApi(routes([]));
    const user = userEvent.setup();
    renderWithApp(<ApprovalsPage />, { user: makeUser(HR, 'HR'), path: '/approvals' });
    await user.click(await screen.findByRole('tab', { name: 'Approved' }));
    expect(router.replace).toHaveBeenLastCalledWith('/approvals?status=APPROVED', {
      scroll: false,
    });
  });

  it('requires a comment to reject, then sends it', async () => {
    const spies = mockApi(
      routes([ITEM], { 'POST /approvals/req-1/reject': () => ({ ...ITEM, status: 'REJECTED' }) }),
    );
    const user = userEvent.setup();
    renderWithApp(<ApprovalsPage />, { user: makeUser(HR, 'HR'), path: '/approvals' });
    await user.click(await screen.findByRole('button', { name: /Reject/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(
      await within(dialog).findByText('A comment of at least 3 characters is required'),
    ).toBeInTheDocument();
    expect(spies.post).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/Comment/), 'Release week');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(spies.post).toHaveBeenCalledWith('/approvals/req-1/reject', {
        comment: 'Release week',
      }),
    );
  });

  it('approves without a comment', async () => {
    const spies = mockApi(
      routes([ITEM], { 'POST /approvals/req-1/approve': () => ({ ...ITEM, status: 'APPROVED' }) }),
    );
    const user = userEvent.setup();
    renderWithApp(<ApprovalsPage />, { user: makeUser(HR, 'HR'), path: '/approvals' });
    await user.click(await screen.findByRole('button', { name: /Approve/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }),
    );
    await waitFor(() => expect(spies.post).toHaveBeenCalledWith('/approvals/req-1/approve', {}));
  });
});

describe('approvals helpers', () => {
  it('builds the API query from URL filters', () => {
    expect(
      buildQuery({
        status: '',
        plan: '',
        q: ' sneha ',
        department: 'Marketing',
        type: 'HALF_DAY',
        leaveTypeId: '',
        from: '2026-12-01',
        to: '',
        flag: 'OLD_PENDING',
        id: '',
      }),
    ).toBe(
      'status=PENDING&q=sneha&department=Marketing&type=HALF_DAY&from=2026-12-01&flag=OLD_PENDING',
    );
  });

  it('writes nothing for leave or requests within the limit', () => {
    expect(wfhApproverMessage(ITEM)).toEqual([]);
  });
});
