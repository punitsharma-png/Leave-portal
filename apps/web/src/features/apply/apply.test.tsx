import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import type { RequestPreview } from '@/lib/types';
import { EMPLOYEE, LEAVE_TYPES, SETTINGS, makeRequest } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { ApplyForm } from './ApplyForm';
import { MyRequests, sortForTab } from './MyRequests';

function preview(overrides: Partial<RequestPreview> = {}): RequestPreview {
  return {
    totalDays: 3,
    byYear: [{ year: 2026, days: 3 }],
    isPast: false,
    leaveType: { id: 2, name: 'Casual', hasBalance: true, isPaid: true },
    balance: [{ year: 2026, allocated: 10, remaining: 9, requested: 3, after: 6 }],
    overBalance: false,
    wfhLimit: [],
    exceedsWfhLimit: false,
    issues: [],
    canSubmit: true,
    canOverride: false,
    ...overrides,
  };
}

const editing = makeRequest();
const WFH_MESSAGE =
  'You already have 2 WFH days in December. This request is your 3rd (limit 2). You can still submit it.';

afterEach(() => vi.restoreAllMocks());

function routes(p: RequestPreview, extra: Record<string, (b?: unknown) => unknown> = {}) {
  return {
    'GET /settings': () => SETTINGS,
    'GET /leave-types': () => LEAVE_TYPES,
    'GET /holidays': () => [],
    'POST /requests/preview': () => p,
    ...extra,
  };
}

describe('ApplyForm', () => {
  it('shows working days and the balance after, live', async () => {
    mockApi(routes(preview()));
    renderWithApp(<ApplyForm editing={editing} onDone={() => undefined} />, {
      user: makeUser(EMPLOYEE),
    });
    expect(await screen.findByText('Total working days')).toBeInTheDocument();
    expect(await screen.findByText('Balance after this request')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
    // there is no "apply on behalf" any more
    expect(screen.queryByText(/on behalf/i)).not.toBeInTheDocument();
  });

  it('offers Sick, Casual and Unpaid; Unpaid explains it uses no balance', async () => {
    mockApi(
      routes(
        preview({
          leaveType: { id: 3, name: 'Unpaid', hasBalance: false, isPaid: false },
          balance: [],
        }),
      ),
    );
    const user = userEvent.setup();
    renderWithApp(<ApplyForm editing={null} onDone={() => undefined} />, {
      user: makeUser(EMPLOYEE),
    });
    await user.click(await screen.findByRole('combobox', { name: 'Leave type' }));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Sick', 'Casual', 'Unpaid (no balance)']);
    expect(screen.queryByRole('option', { name: /Paid$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Unpaid/ }));
    expect(
      screen.getByText(
        /Unpaid leave has no quota and does not use your balance; these days are unpaid/,
      ),
    ).toBeInTheDocument();
  });

  it('WFH: shows the month count and the amber warning, and still allows submitting (WARN)', async () => {
    const warn = preview({
      leaveType: null,
      balance: [],
      exceedsWfhLimit: true,
      wfhLimit: [
        {
          month: '2026-12',
          taken: 2,
          takenDates: [
            { date: '2026-12-01', isHalfDay: false },
            { date: '2026-12-02', isHalfDay: false },
          ],
          requested: 1,
          total: 3,
          limit: 2,
          exceeds: true,
        },
      ],
      issues: [
        { code: 'WFH_LIMIT', severity: 'warning', message: WFH_MESSAGE, overridable: false },
      ],
    });
    const spies = mockApi(
      routes(warn, {
        'PATCH /requests/': (body) => ({
          request: { ...editing, ...(body as object) },
          issues: [],
        }),
      }),
    );
    const user = userEvent.setup();
    renderWithApp(
      <ApplyForm
        editing={makeRequest({ type: 'WFH', leaveType: null })}
        onDone={() => undefined}
      />,
      { user: makeUser(EMPLOYEE) },
    );
    expect(screen.queryByRole('combobox', { name: 'Leave type' })).not.toBeInTheDocument();
    const alert = await screen.findByText(WFH_MESSAGE);
    expect(alert.closest('[role="alert"]')).toHaveTextContent('Over the monthly WFH limit');
    expect(screen.getByText('WFH this month')).toBeInTheDocument();
    expect(screen.getByText('of 2')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: /Save changes/ });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    await waitFor(() => expect(spies.patch).toHaveBeenCalled());
  });

  it('BLOCK mode: the limit is an error and the request cannot be submitted', async () => {
    mockApi(
      routes(
        preview({
          leaveType: null,
          balance: [],
          canSubmit: false,
          exceedsWfhLimit: true,
          issues: [
            {
              code: 'WFH_LIMIT',
              severity: 'error',
              message:
                'You already have 2 WFH days in December. The monthly WFH limit is enforced, so it cannot be submitted.',
              overridable: false,
            },
          ],
        }),
      ),
    );
    renderWithApp(
      <ApplyForm
        editing={makeRequest({ type: 'WFH', leaveType: null })}
        onDone={() => undefined}
      />,
      { user: makeUser(EMPLOYEE) },
    );
    expect(await screen.findByText(/cannot be submitted/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save changes/ })).toBeDisabled();
  });

  it('blocks submit on an error and shows the message', async () => {
    mockApi(
      routes(
        preview({
          canSubmit: false,
          issues: [
            {
              code: 'OVERLAP',
              severity: 'error',
              message: 'You already have a request on these dates',
              overridable: true,
            },
          ],
        }),
      ),
    );
    renderWithApp(<ApplyForm editing={editing} onDone={() => undefined} />, {
      user: makeUser(EMPLOYEE),
    });
    expect(
      await screen.findByText('You already have a request on these dates'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save changes/ })).toBeDisabled();
    expect(screen.queryByLabelText(/Override reason/)).not.toBeInTheDocument();
  });

  it('sends the edited request to the API', async () => {
    const spies = mockApi(
      routes(preview(), {
        'PATCH /requests/': (body) => ({
          request: { ...editing, ...(body as object) },
          issues: [],
        }),
      }),
    );
    const user = userEvent.setup();
    const onDone = vi.fn();
    renderWithApp(<ApplyForm editing={editing} onDone={onDone} />, { user: makeUser(EMPLOYEE) });
    const save = await screen.findByRole('button', { name: /Save changes/ });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(spies.patch).toHaveBeenCalledWith('/requests/req-1', {
      type: 'LEAVE',
      leaveTypeId: 2,
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      isHalfDay: false,
      halfDaySession: null,
      reason: 'Trip',
    });
  });
});

describe('MyRequests', () => {
  it('flags requests over the WFH limit and lets pending ones be edited or cancelled', async () => {
    mockApi({
      'GET /requests/mine': () => [
        makeRequest({ id: 'w', type: 'WFH', leaveType: null, exceedsWfhLimit: true }),
      ],
    });
    renderWithApp(<MyRequests onEdit={() => undefined} />, { user: makeUser(EMPLOYEE) });
    const item = (await screen.findByText('Over the monthly WFH limit')).closest(
      'li',
    ) as HTMLElement;
    expect(within(item).getByText('WFH')).toBeInTheDocument();
    expect(within(item).getByRole('button', { name: /Edit/ })).toBeInTheDocument();
    expect(within(item).getByRole('button', { name: /Cancel request/ })).toBeInTheDocument();
  });
});

describe('sortForTab', () => {
  it('puts upcoming approved first (soonest first), then past ones', () => {
    const base = makeRequest({ status: 'APPROVED' });
    const rows = [
      { ...base, id: 'past', startDate: '2026-10-01', endDate: '2026-10-01' },
      { ...base, id: 'later', startDate: '2026-12-20', endDate: '2026-12-20' },
      { ...base, id: 'soon', startDate: '2026-12-01', endDate: '2026-12-02' },
      { ...base, id: 'pending', status: 'PENDING' as const },
    ];
    expect(sortForTab(rows, 'APPROVED', '2026-11-27').map((r) => r.id)).toEqual([
      'soon',
      'later',
      'past',
    ]);
  });
});
