import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '@/test/mockApi';
import {
  FakeSubscription,
  FCM,
  IPHONE_UA,
  pushBrowser,
  resetPushBrowser,
} from '@/test/pushBrowser';
import { disablePush, enablePush, getPushState, syncPush, urlBase64ToBytes } from './push';
import { NOTIFY_SNOOZE_KEY, NotificationPrompt, PhoneNotificationsCard } from './PushControls';

const KEY =
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

/** In-memory storage: under Node 26 `localStorage` is Node's own. */
class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length(): number {
    return this.items.size;
  }
  clear(): void {
    this.items.clear();
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
});
afterEach(() => {
  vi.restoreAllMocks();
  resetPushBrowser();
});

describe('push helpers', () => {
  it('decodes the base64url server key into bytes', () => {
    const bytes = urlBase64ToBytes(KEY);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes).toHaveLength(65); // an uncompressed P-256 public key
    expect(bytes[0]).toBe(4);
  });

  it('works out where this device stands', async () => {
    pushBrowser({ userAgent: IPHONE_UA, standalone: false });
    expect(await getPushState(KEY)).toBe('needs-install');
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser({ withServiceWorker: false });
    expect(await getPushState(KEY)).toBe('unsupported');
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser();
    expect(await getPushState(null)).toBe('server-off');
    expect(await getPushState(KEY)).toBe('off');
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser({ permission: 'denied' });
    expect(await getPushState(KEY)).toBe('denied');
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser({ permission: 'granted', existing: new FakeSubscription(`${FCM}a`) });
    expect(await getPushState(KEY)).toBe('on');
  });

  it('an installed iPhone app can use push', async () => {
    pushBrowser({ userAgent: IPHONE_UA, standalone: true });
    expect(await getPushState(KEY)).toBe('off');
  });

  it('turning on asks first, then subscribes with the server key and saves the device', async () => {
    const browser = pushBrowser();
    const spies = mockApi({ 'POST /push/subscriptions': () => undefined });
    expect(await enablePush(KEY)).toBe('on');

    const asked = browser.notification.requestPermission.mock.invocationCallOrder[0] ?? 0;
    const registered = browser.serviceWorker.register.mock.invocationCallOrder[0] ?? 0;
    expect(asked).toBeLessThan(registered); // iPhone only allows the question right after a tap
    expect(browser.serviceWorker.register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(browser.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToBytes(KEY),
    });
    expect(spies.post).toHaveBeenCalledWith('/push/subscriptions', {
      endpoint: `${FCM}new-device`,
      expirationTime: null,
      keys: { p256dh: 'p256', auth: 'auth' },
    });
  });

  it('a refused permission subscribes nothing', async () => {
    const browser = pushBrowser({ answer: 'denied' });
    const spies = mockApi({});
    expect(await enablePush(KEY)).toBe('denied');
    expect(browser.serviceWorker.register).not.toHaveBeenCalled();
    expect(spies.post).not.toHaveBeenCalled();
  });

  it('turning off removes the device from the account and from the browser', async () => {
    const existing = new FakeSubscription(`${FCM}phone`);
    pushBrowser({ permission: 'granted', existing });
    const spies = mockApi({ 'DELETE /push/subscriptions': () => undefined });
    await disablePush();
    expect(spies.delete).toHaveBeenCalledWith('/push/subscriptions', {
      data: { endpoint: `${FCM}phone` },
    });
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  it('turning off still stops the browser side when the server cannot be reached', async () => {
    const existing = new FakeSubscription(`${FCM}phone`);
    pushBrowser({ permission: 'granted', existing });
    mockApi({}); // DELETE rejects
    await disablePush();
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  it('on start, re-saves an existing subscription, and never asks on its own', async () => {
    const existing = new FakeSubscription(`${FCM}phone`);
    pushBrowser({ permission: 'granted', existing });
    const spies = mockApi({ 'POST /push/subscriptions': () => undefined });
    await syncPush();
    expect(spies.post).toHaveBeenCalledWith('/push/subscriptions', existing.toJSON());

    resetPushBrowser();
    vi.restoreAllMocks();
    const browser = pushBrowser({ permission: 'default' });
    const quiet = mockApi({});
    await syncPush();
    expect(browser.notification.requestPermission).not.toHaveBeenCalled();
    expect(quiet.post).not.toHaveBeenCalled();
  });
});

describe('PhoneNotificationsCard', () => {
  it('turns notifications on from the switch', async () => {
    pushBrowser();
    mockApi({
      'GET /push/public-key': () => ({ publicKey: KEY }),
      'POST /push/subscriptions': () => undefined,
    });
    render(<PhoneNotificationsCard />);
    const toggle = await screen.findByRole('switch', { name: 'Notifications on this device' });
    expect(await screen.findByText(/Off for this device/)).toBeInTheDocument();
    expect(toggle).toBeEnabled();
    await userEvent.click(toggle);
    expect(await screen.findByText(/On for this device/)).toBeInTheDocument();
    expect(toggle).toBeChecked();
  });

  it('explains a blocked browser and an iPhone that is not installed, with the switch disabled', async () => {
    pushBrowser({ permission: 'denied' });
    mockApi({ 'GET /push/public-key': () => ({ publicKey: KEY }) });
    const { unmount } = render(<PhoneNotificationsCard />);
    expect(await screen.findByText(/Blocked in this browser/)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
    unmount();
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser({ userAgent: IPHONE_UA, standalone: false });
    mockApi({ 'GET /push/public-key': () => ({ publicKey: KEY }) });
    render(<PhoneNotificationsCard />);
    expect(await screen.findByText(/add Leave Portal to your Home Screen/)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
  });
});

describe('NotificationPrompt', () => {
  it('shows only inside the installed app, while notifications are off', async () => {
    pushBrowser({ standalone: false });
    mockApi({ 'GET /push/public-key': () => ({ publicKey: KEY }) });
    const { unmount } = render(<NotificationPrompt />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    unmount();
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser({ standalone: true });
    mockApi({ 'GET /push/public-key': () => ({ publicKey: KEY }) });
    render(<NotificationPrompt />);
    expect(
      await screen.findByRole('dialog', { name: 'Get notified on this phone' }),
    ).toBeInTheDocument();
  });

  it('Turn on subscribes and hides; Not now hides it for 30 days', async () => {
    const browser = pushBrowser({ standalone: true });
    const spies = mockApi({
      'GET /push/public-key': () => ({ publicKey: KEY }),
      'POST /push/subscriptions': () => undefined,
    });
    const { unmount } = render(<NotificationPrompt />);
    await userEvent.click(await screen.findByRole('button', { name: /Turn on/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(browser.pushManager.subscribe).toHaveBeenCalled();
    expect(spies.post).toHaveBeenCalledWith(
      '/push/subscriptions',
      expect.objectContaining({ endpoint: `${FCM}new-device` }),
    );
    unmount();
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser({ standalone: true });
    mockApi({ 'GET /push/public-key': () => ({ publicKey: KEY }) });
    render(<NotificationPrompt />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(storage.getItem(NOTIFY_SNOOZE_KEY)).not.toBeNull();
  });

  it('stays away when notifications are already on, or the server has no key', async () => {
    pushBrowser({
      standalone: true,
      permission: 'granted',
      existing: new FakeSubscription(`${FCM}a`),
    });
    mockApi({ 'GET /push/public-key': () => ({ publicKey: KEY }) });
    const { unmount } = render(<NotificationPrompt />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    unmount();
    resetPushBrowser();
    vi.restoreAllMocks();

    pushBrowser({ standalone: true });
    mockApi({ 'GET /push/public-key': () => ({ publicKey: null }) });
    render(<NotificationPrompt />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
