import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, vi } from 'vitest';
import { EMPLOYEE } from '@/test/fixtures';
import { mockApi } from '@/test/mockApi';
import { router } from '@/test/navigation';
import { makeUser, renderWithApp } from '@/test/render';
import { badgeLabel, type NotificationItem } from './api';
import { NotificationBell } from './NotificationBell';
import { NotificationsPage } from './NotificationsPage';
import { isNotificationItem, NotificationStream } from './NotificationStream';

const item = (n: number, over: Partial<NotificationItem> = {}): NotificationItem => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  type: 'request.approved',
  title: `Leave approved ${n}`,
  message: `Your Casual leave ${n} was approved by Priya Sharma.`,
  link: '/apply',
  kind: 'direct',
  isRead: false,
  createdAt: new Date(Date.now() - n * 60_000).toISOString(),
  ...over,
});

/** Minimal EventSource the tests drive by hand. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = FakeEventSource.CONNECTING;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, ((e: MessageEvent<string>) => void)[]>();
  constructor(
    readonly url: string,
    readonly init?: EventSourceInit,
  ) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, data: unknown) {
    this.readyState = FakeEventSource.OPEN;
    for (const fn of this.listeners.get(type) ?? []) {
      fn(new MessageEvent(type, { data: JSON.stringify(data) }));
    }
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}

const user = makeUser(EMPLOYEE);

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('badgeLabel / isNotificationItem', () => {
  it('caps the badge at 99+', () => {
    expect(badgeLabel(7)).toBe('7');
    expect(badgeLabel(99)).toBe('99');
    expect(badgeLabel(100)).toBe('99+');
  });

  it('accepts only well-formed live messages', () => {
    expect(isNotificationItem(item(1))).toBe(true);
    expect(isNotificationItem({ ...item(1), kind: 'other' })).toBe(false);
    expect(isNotificationItem({ id: 'x' })).toBe(false);
    expect(isNotificationItem(null)).toBe(false);
  });
});

describe('NotificationBell', () => {
  it('shows the unread count in the badge and the label, capped at 99+', async () => {
    mockApi({ 'GET /notifications/unread-count': () => ({ count: 150 }) });
    renderWithApp(<NotificationBell />, { user });
    const bell = await screen.findByRole('button', { name: 'Notifications, 150 unread' });
    expect(within(bell).getByText('99+')).toBeInTheDocument();
  });

  it('lists the latest 10; opening one marks it read and goes to its link', async () => {
    const latest = Array.from({ length: 3 }, (_, i) => item(i + 1));
    const spies = mockApi({
      'GET /notifications/unread-count': () => ({ count: 3 }),
      'GET /notifications?': () => ({ items: latest, nextCursor: null }),
      'POST /notifications/': () => ({ ...latest[0], isRead: true }),
    });
    renderWithApp(<NotificationBell />, { user });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 3 unread' }));
    const list = await screen.findByRole('list', { name: 'Latest notifications' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(spies.get).toHaveBeenCalledWith('/notifications?limit=10');

    await userEvent.click(within(list).getByRole('button', { name: /Leave approved 1/ }));
    expect(spies.post).toHaveBeenCalledWith(`/notifications/${latest[0]?.id}/read`);
    expect(router.push).toHaveBeenCalledWith('/apply');
  });

  it('marks all as read', async () => {
    let unread = 2;
    const spies = mockApi({
      'GET /notifications/unread-count': () => ({ count: unread }),
      'GET /notifications?': () => ({
        items: [item(1, { isRead: unread === 0 }), item(2, { isRead: unread === 0 })],
        nextCursor: null,
      }),
      'POST /notifications/read-all': () => {
        unread = 0;
        return { updated: 2 };
      },
    });
    renderWithApp(<NotificationBell />, { user });
    await userEvent.click(await screen.findByRole('button', { name: /Notifications, 2 unread/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Mark all as read/ }));
    expect(spies.post).toHaveBeenCalledWith('/notifications/read-all');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument(),
    );
  });

  it('shows an empty state with a link to the full page', async () => {
    mockApi({
      'GET /notifications/unread-count': () => ({ count: 0 }),
      'GET /notifications?': () => ({ items: [], nextCursor: null }),
    });
    renderWithApp(<NotificationBell />, { user });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText('You are all caught up')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/notifications');
  });
});

describe('live stream', () => {
  it('opens the stream, and a new notification bumps the badge', async () => {
    mockApi({ 'GET /notifications/unread-count': () => ({ count: 1 }) });
    renderWithApp(
      <NotificationStream>
        <NotificationBell />
      </NotificationStream>,
      { user },
    );
    await screen.findByRole('button', { name: 'Notifications, 1 unread' });
    const source = FakeEventSource.instances[0];
    expect(source?.url).toBe('/api/notifications/stream');
    expect(source?.init?.withCredentials).toBe(true);

    act(() => source?.emit('notification', item(9)));
    expect(
      await screen.findByRole('button', { name: 'Notifications, 2 unread' }),
    ).toBeInTheDocument();

    // Malformed messages are ignored.
    act(() => source?.emit('notification', { id: 'bad' }));
    expect(screen.getByRole('button', { name: 'Notifications, 2 unread' })).toBeInTheDocument();
  });

  it('refreshes the session and reconnects when the server ends an expired stream', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const spies = mockApi({
        'GET /notifications/unread-count': () => ({ count: 0 }),
        'POST /auth/refresh': () => ({}),
      });
      renderWithApp(
        <NotificationStream>
          <NotificationBell />
        </NotificationStream>,
        { user },
      );
      const first = FakeEventSource.instances[0];
      act(() => first?.emit('session-expired', {}));
      expect(first?.readyState).toBe(FakeEventSource.CLOSED);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });
      expect(spies.post).toHaveBeenCalledWith('/auth/refresh');
      expect(FakeEventSource.instances).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('NotificationsPage', () => {
  it('pages with "Load more" and switches to Unread via the URL', async () => {
    const page1 = Array.from({ length: 20 }, (_, i) => item(i + 1, { isRead: i % 2 === 0 }));
    const page2 = [item(21)];
    const spies = mockApi({
      'GET /notifications/unread-count': () => ({ count: 11 }),
      'GET /notifications?limit=20&cursor=': () => ({ items: page2, nextCursor: null }),
      'GET /notifications?limit=20&unread=true': () => ({
        items: page1.filter((i) => !i.isRead),
        nextCursor: null,
      }),
      'GET /notifications?limit=20': () => ({ items: page1, nextCursor: page1[19]?.id ?? null }),
    });
    renderWithApp(<NotificationsPage />, { user, path: '/notifications' });
    const list = await screen.findByRole('list', { name: 'Notifications' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(20);

    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(21));
    expect(spies.get).toHaveBeenCalledWith(`/notifications?limit=20&cursor=${page1[19]?.id}`);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Unread (11)' }));
    expect(router.replace).toHaveBeenCalled();
  });

  it('shows the empty state', async () => {
    mockApi({
      'GET /notifications/unread-count': () => ({ count: 0 }),
      'GET /notifications?': () => ({ items: [], nextCursor: null }),
    });
    renderWithApp(<NotificationsPage />, { user, path: '/notifications' });
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  });
});
