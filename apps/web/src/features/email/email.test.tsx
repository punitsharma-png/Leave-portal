import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, vi } from 'vitest';
import { NotificationsSection } from '@/features/settings/CommunicationSections';
import { ADMIN, SETTINGS } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { makeUser, renderWithApp } from '@/test/render';
import { EmailLogPage, type EmailLogItem } from './EmailLogPage';

afterEach(() => vi.restoreAllMocks());

const failed: EmailLogItem = {
  id: '33333333-3333-4333-8333-333333333333',
  template: 'request-approved',
  subject: 'Approved: Casual leave, 10–11 Dec',
  status: 'FAILED',
  recipients: 1,
  to: ['karan@acme.test'],
  attempts: 5,
  lastError: 'HTTP 503: backend error',
  queuedAt: '2026-12-01T05:00:00.000Z',
  sentAt: null,
};

describe('EmailLogPage', () => {
  it('lists emails with status, attempts and the error, and retries a failed one', async () => {
    const spies = mockApi({
      'GET /admin/email/logs': () => ({
        items: [failed, { ...failed, id: 'x', status: 'SENT', lastError: null, attempts: 1 }],
        nextCursor: null,
      }),
      [`POST /admin/email/logs/${failed.id}/retry`]: () => ({ ...failed, status: 'QUEUED' }),
    });
    renderWithApp(<EmailLogPage />, {
      user: makeUser(ADMIN, 'ADMIN'),
      path: '/admin/email?status=FAILED',
    });
    expect(spies.get).toHaveBeenCalledWith('/admin/email/logs?limit=50&status=FAILED');
    const table = await screen.findByRole('table');
    expect(within(table).getAllByText('HTTP 503: backend error').length).toBeGreaterThan(0);
    const retry = within(table).getAllByRole('button', { name: /Retry/ });
    expect(retry).toHaveLength(1); // only the failed one
    await userEvent.click(retry[0] as HTMLElement);
    expect(spies.post).toHaveBeenCalledWith(`/admin/email/logs/${failed.id}/retry`);
  });
});

describe('NotificationsSection', () => {
  it('saves the channel switches per event', async () => {
    const spies = mockApi({ 'PATCH /settings/': () => ({}) });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <NotificationsSection settings={{ ...SETTINGS, notificationChannels: {} }} />
      </QueryClientProvider>,
    );
    await userEvent.click(
      screen.getByRole('switch', { name: 'Request submitted (to approvers): email' }),
    );
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));
    expect(spies.patch).toHaveBeenCalledWith('/settings/notificationChannels', {
      value: { 'request.submitted': { inApp: true, email: false, push: true } },
    });
    expect(screen.getByText(/Never includes the reason/)).toBeInTheDocument();
  });

  it('has a comp-off request row, on in both channels by default, that can be switched', async () => {
    const spies = mockApi({ 'PATCH /settings/': () => ({}) });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <NotificationsSection settings={{ ...SETTINGS, notificationChannels: {} }} />
      </QueryClientProvider>,
    );
    const label = 'Comp-off request submitted (to approvers)';
    expect(screen.getByRole('switch', { name: `${label}: in-app` })).toBeChecked();
    expect(screen.getByRole('switch', { name: `${label}: email` })).toBeChecked();
    await userEvent.click(screen.getByRole('switch', { name: `${label}: in-app` }));
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));
    expect(spies.patch).toHaveBeenCalledWith('/settings/notificationChannels', {
      value: { 'compoff.submitted': { inApp: false, email: true, push: true } },
    });
  });
  it('has comp-off approved and rejected rows for the employee, on in both channels by default', async () => {
    const spies = mockApi({ 'PATCH /settings/': () => ({}) });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <NotificationsSection settings={{ ...SETTINGS, notificationChannels: {} }} />
      </QueryClientProvider>,
    );
    for (const label of [
      'Comp-off approved (to the employee)',
      'Comp-off rejected (to the employee)',
    ]) {
      expect(screen.getByRole('switch', { name: `${label}: in-app` })).toBeChecked();
      expect(screen.getByRole('switch', { name: `${label}: email` })).toBeChecked();
    }
    await userEvent.click(
      screen.getByRole('switch', { name: 'Comp-off rejected (to the employee): email' }),
    );
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));
    expect(spies.patch).toHaveBeenCalledWith('/settings/notificationChannels', {
      value: { 'compoff.rejected': { inApp: true, email: false, push: true } },
    });
  });

  it('has a Push column: on by default, switchable, and off while In-app is off', async () => {
    const spies = mockApi({ 'PATCH /settings/': () => ({}) });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <NotificationsSection
          settings={{
            ...SETTINGS,
            notificationChannels: {
              'request.cancelled': { inApp: false, email: true, push: true },
            },
          }}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('columnheader', { name: 'Push' })).toBeInTheDocument();
    // a push copies an in-app notification
    const cancelled = screen.getByRole('switch', { name: 'Request cancelled: push' });
    expect(cancelled).not.toBeChecked();
    expect(cancelled).toBeDisabled();

    const approved = screen.getByRole('switch', {
      name: 'Request approved (+ announcement): push',
    });
    expect(approved).toBeChecked();
    await userEvent.click(approved);
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));
    expect(spies.patch).toHaveBeenCalledWith('/settings/notificationChannels', {
      value: {
        'request.cancelled': { inApp: false, email: true, push: true },
        'request.approved': { inApp: true, email: true, push: false },
      },
    });
  });
});
