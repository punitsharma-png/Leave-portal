import { vi } from 'vitest';

export const FCM = 'https://fcm.googleapis.com/fcm/send/';
export const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36';
export const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** What PushManager hands out: an endpoint, keys, and unsubscribe. */
export class FakeSubscription {
  readonly unsubscribe = vi.fn(() => Promise.resolve(true));
  constructor(readonly endpoint: string) {}
  toJSON(): PushSubscriptionJSON {
    return {
      endpoint: this.endpoint,
      expirationTime: null,
      keys: { p256dh: 'p256', auth: 'auth' },
    };
  }
}

/**
 * A browser with Web Push (jsdom has none): Notification permission, a service worker
 * registration and its PushManager. Undo with `resetPushBrowser`.
 */
export function pushBrowser(
  options: {
    permission?: NotificationPermission;
    /** what the permission question answers */
    answer?: NotificationPermission;
    existing?: FakeSubscription | null;
    standalone?: boolean;
    userAgent?: string;
    touchPoints?: number;
    withServiceWorker?: boolean;
  } = {},
) {
  let subscription = options.existing ?? null;
  const pushManager = {
    getSubscription: vi.fn(() => Promise.resolve(subscription)),
    subscribe: vi.fn(() => {
      subscription = new FakeSubscription(`${FCM}new-device`);
      return Promise.resolve(subscription);
    }),
  };
  const registration = { pushManager };
  const serviceWorker = {
    getRegistration: vi.fn(() => Promise.resolve(registration)),
    register: vi.fn(() => Promise.resolve(registration)),
    ready: Promise.resolve(registration),
  };
  if (options.withServiceWorker !== false) {
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: serviceWorker,
    });
    setGlobal('PushManager', function PushManager() {});
  }
  const notification = {
    permission: options.permission ?? 'default',
    requestPermission: vi.fn(() => {
      notification.permission = options.answer ?? 'granted';
      return Promise.resolve(notification.permission);
    }),
  };
  setGlobal('Notification', notification);
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(options.userAgent ?? ANDROID_UA);
  Object.defineProperty(window.navigator, 'maxTouchPoints', {
    configurable: true,
    get: () => options.touchPoints ?? 5,
  });
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: !!options.standalone && query.includes('standalone'),
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
  return { pushManager, serviceWorker, notification, current: () => subscription };
}

/** Only this helper's globals: other stubs (for example storage) stay in place. */
function setGlobal(name: 'Notification' | 'PushManager', value: unknown): void {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

export function resetPushBrowser(): void {
  Reflect.deleteProperty(globalThis, 'Notification');
  Reflect.deleteProperty(globalThis, 'PushManager');
  Reflect.deleteProperty(window.navigator, 'serviceWorker');
  Reflect.deleteProperty(window.navigator, 'maxTouchPoints');
}
