import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import type { Presence } from '@/features/dashboard/types';
import { EMPLOYEE, HR } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { router } from '@/test/navigation';
import { makeUser, renderWithApp } from '@/test/render';
import { PresencePage } from './PresencePage';

afterEach(() => vi.restoreAllMocks());

const DAY: Presence = {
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

describe('PresencePage', () => {
  it('reads date and status from the URL (dashboard click-through)', async () => {
    const spies = mockApi({ 'GET /dashboard/presence': () => DAY });
    renderWithApp(<PresencePage />, {
      user: makeUser(HR, 'HR'),
      path: '/presence?date=today&status=WFH',
    });
    expect(await screen.findAllByText('Meera Nair')).not.toHaveLength(0);
    expect(screen.queryByText('Sneha Reddy')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /WFH \(1\)/ })).toHaveAttribute('aria-selected', 'true');
    expect(spies.get).toHaveBeenCalledWith('/dashboard/presence?date=today');
  });

  it('shows status tags with AM/PM and keeps filters in the URL', async () => {
    mockApi({ 'GET /dashboard/presence': () => DAY });
    const user = userEvent.setup();
    renderWithApp(<PresencePage />, {
      user: makeUser(HR, 'HR'),
      path: '/presence?date=2026-11-27&status=LEAVE',
    });
    const rows = await screen.findAllByText('Vikram Singh');
    const row = rows[0]?.closest('tr') as HTMLElement;
    expect(within(row).getByText('Sick')).toBeInTheDocument();
    expect(within(row).getByText('AM')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /In office/ }));
    await waitFor(() =>
      expect(router.replace).toHaveBeenLastCalledWith(
        '/presence?date=2026-11-27&status=IN_OFFICE',
        {
          scroll: false,
        },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Next day' }));
    expect(router.replace).toHaveBeenLastCalledWith(expect.stringMatching(/date=2026-11-28/), {
      scroll: false,
    });
  });

  it('says so when a date is not visible to an employee and shows today instead', async () => {
    mockApi({
      'GET /dashboard/presence': () => ({
        ...DAY,
        fellBack: true,
        requestedDate: '2026-09-03',
        notice: "Colleagues' availability is visible for today only.",
      }),
    });
    renderWithApp(<PresencePage />, {
      user: makeUser(EMPLOYEE),
      path: '/presence?date=2026-09-03',
    });
    expect(
      await screen.findByText(/Colleagues' availability is visible for today only\. Showing today/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveValue('2026-11-27');
  });

  it('shows Weekend / Holiday instead of a list', async () => {
    mockApi({
      'GET /dashboard/presence': () => ({
        ...DAY,
        status: 'HOLIDAY',
        holiday: 'Christmas Day',
        date: '2026-12-25',
      }),
    });
    renderWithApp(<PresencePage />, {
      user: makeUser(HR, 'HR'),
      path: '/presence?date=2026-12-25',
    });
    expect(await screen.findByText('Holiday: Christmas Day')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
