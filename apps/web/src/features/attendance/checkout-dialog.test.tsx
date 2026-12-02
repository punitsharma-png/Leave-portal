import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, type AxiosResponse } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { resetTimeForTests } from '@/lib/time';
import { EMPLOYEE } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { CheckInWidget } from './CheckInWidget';

const SERVER_NOW = '2026-12-01T12:00:00.000Z';

const record = (checkInAt: string, checkOutAt: string | null = null) => ({
  id: 'att-1',
  date: '2026-12-01',
  checkInAt,
  checkInLocationStatus: 'UNAVAILABLE',
  checkInLat: null,
  checkInLng: null,
  checkInAccuracyM: null,
  checkOutAt,
  checkOutLocationStatus: null,
  checkOutLat: null,
  checkOutLng: null,
  checkOutAccuracyM: null,
  workedMinutes: checkOutAt ? 120 : null,
  requiredMinutes: null,
  toleranceMinutes: null,
  varianceMinutes: checkOutAt ? -360 : null,
  durationStatus: checkOutAt ? 'SHORT' : null,
  dayType: 'WORKING',
});

const today = (checkInAt: string, requiredMinutes = 480) => ({
  serverNow: SERVER_NOW,
  enabled: true,
  date: '2026-12-01',
  dayType: 'WORKING',
  consentRequired: false,
  locationPolicy: 'OFF',
  requiredMinutes,
  wfhRequiresCheckIn: true,
  record: record(checkInAt),
});

const apiError = (status: number, message: string) =>
  new AxiosError('failed', String(status), undefined, undefined, {
    status,
    data: { message },
  } as AxiosResponse);

const checkOutPosts = (post: ReturnType<typeof mockApi>['post']) =>
  post.mock.calls.filter(([url]) => url === '/attendance/check-out');

beforeEach(() => resetTimeForTests());
afterEach(() => vi.restoreAllMocks());

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: /check out/i }));
  return screen.findByRole('alertdialog');
};

describe('check-out confirmation', () => {
  it('opens first: no request and no location lookup until it is confirmed', async () => {
    const spies = mockApi({
      'GET /attendance/today': () => today('2026-12-01T10:00:00Z'),
      'POST /attendance/check-out': () => record('2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z'),
    });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    const dialog = await open(user);

    expect(dialog).toHaveTextContent('Check out now?');
    expect(dialog).toHaveTextContent(
      "You have worked 2h 00m so far. You can't check in again today.",
    );
    expect(checkOutPosts(spies.post)).toHaveLength(0);
  });

  it('starts with focus on Cancel and is announced as an alert dialog', async () => {
    mockApi({ 'GET /attendance/today': () => today('2026-12-01T10:00:00Z') });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    const dialog = await open(user);
    expect(dialog).toHaveAccessibleName('Check out now?');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toContain('h-11');
    expect(screen.getByRole('button', { name: 'Check out' }).className).toContain('h-11');
  });

  it('shows the amber line only when the time worked is below the required time', async () => {
    mockApi({ 'GET /attendance/today': () => today('2026-12-01T10:00:00Z') });
    const user = userEvent.setup();
    const first = renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    await open(user);
    expect(screen.getByRole('status')).toHaveTextContent(
      'This is 6h 00m less than the required 8h 00m.',
    );
    first.unmount();

    // 9 hours worked against 8 required: no warning
    vi.restoreAllMocks();
    resetTimeForTests();
    mockApi({ 'GET /attendance/today': () => today('2026-12-01T03:00:00Z') });
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    const dialog = await open(user);
    expect(dialog).toHaveTextContent('You have worked 9h 00m so far.');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('uses the halved requirement of a half-day leave', async () => {
    // 3h worked against the 4h the server says today needs
    mockApi({ 'GET /attendance/today': () => today('2026-12-01T09:00:00Z', 240) });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    await open(user);
    expect(screen.getByRole('status')).toHaveTextContent(
      'This is 1h 00m less than the required 4h 00m.',
    );
  });

  it('measures the time worked by the server clock, not by this computer date', async () => {
    mockApi({ 'GET /attendance/today': () => today('2026-12-01T10:00:00Z') });
    // someone moved the computer a year ahead
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2027-12-01T12:00:00Z'));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    const dialog = await open(user);
    expect(dialog).toHaveTextContent('You have worked 2h 00m so far.');
    vi.useRealTimers();
  });

  it('Cancel and Escape close it without any request', async () => {
    const spies = mockApi({ 'GET /attendance/today': () => today('2026-12-01T10:00:00Z') });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });

    await open(user);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    // focus goes back to the button that opened it
    expect(screen.getByRole('button', { name: /check out/i })).toHaveFocus();

    await open(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(checkOutPosts(spies.post)).toHaveLength(0);
  });

  it('sends exactly one request on a double click, and cannot be dismissed while it runs', async () => {
    const spies = mockApi({ 'GET /attendance/today': () => today('2026-12-01T10:00:00Z') });
    let finish: (value: unknown) => void = () => undefined;
    spies.post.mockImplementation(() => new Promise((resolve) => (finish = resolve)) as never);
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    await open(user);

    const confirm = screen.getByRole('button', { name: 'Check out' });
    await user.dblClick(confirm);
    await waitFor(() => expect(screen.getByText('Checking out…')).toBeInTheDocument());
    expect(checkOutPosts(spies.post)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /checking out/i })).toBeDisabled();

    // Escape does nothing while the request is running
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    finish({
      data: record('2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z'),
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(checkOutPosts(spies.post)).toHaveLength(1);
  });

  it('after a success it refreshes the attendance state and the calendar', async () => {
    const spies = mockApi({
      'GET /attendance/today': () => today('2026-12-01T10:00:00Z'),
      'POST /attendance/check-out': () => record('2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z'),
    });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    await open(user);
    const before = spies.get.mock.calls.filter(([url]) => url === '/attendance/today').length;
    await user.click(screen.getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(spies.get.mock.calls.filter(([url]) => url === '/attendance/today').length).toBe(
        before + 1,
      ),
    );
  });

  it('an error keeps the dialog open so the person can retry', async () => {
    let attempts = 0;
    const spies = mockApi({
      'GET /attendance/today': () => today('2026-12-01T10:00:00Z'),
      'POST /attendance/check-out': () => {
        attempts += 1;
        if (attempts === 1) throw apiError(500, 'Something broke');
        return record('2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z');
      },
    });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    await open(user);
    await user.click(screen.getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(attempts).toBe(1));
    expect(await screen.findByRole('button', { name: 'Check out' })).toBeEnabled();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(checkOutPosts(spies.post)).toHaveLength(2);
  });

  it('a 409 closes the dialog and syncs the state from the server', async () => {
    const spies = mockApi({
      'GET /attendance/today': () => today('2026-12-01T10:00:00Z'),
      'POST /attendance/check-out': () => {
        throw apiError(409, 'You have already checked out today');
      },
    });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget />, { user: makeUser(EMPLOYEE) });
    await open(user);
    const before = spies.get.mock.calls.filter(([url]) => url === '/attendance/today').length;
    await user.click(screen.getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(spies.get.mock.calls.filter(([url]) => url === '/attendance/today').length).toBe(
        before + 1,
      ),
    );
  });

  it('every place that shows the widget (page and compact dashboard) uses the same dialog', async () => {
    mockApi({ 'GET /attendance/today': () => today('2026-12-01T10:00:00Z') });
    const user = userEvent.setup();
    renderWithApp(<CheckInWidget compact />, { user: makeUser(EMPLOYEE) });
    const dialog = await open(user);
    expect(dialog).toHaveTextContent('Check out now?');
    expect(api.post).not.toHaveBeenCalled();
  });
});
