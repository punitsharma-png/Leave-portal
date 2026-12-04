/**
 * Web Push on this device: the service worker (/sw.js) shows notifications while the app is
 * closed; the API keeps one subscription per device (POST / DELETE /api/push/subscriptions).
 *
 * iPhone and iPad allow push only inside the app added to the Home Screen (iOS 16.4+), and the
 * permission question may only follow a tap, so `enablePush` must be called from a click handler.
 */
import { api } from '@/lib/api';
import { isAppleMobile, isStandalone } from './device';

export type PushState =
  /** this browser cannot do push */
  | 'unsupported'
  /** iPhone / iPad in Safari: add the app to the Home Screen first */
  | 'needs-install'
  /** the server has no VAPID keys */
  | 'server-off'
  /** the person blocked notifications for this site */
  | 'denied'
  | 'off'
  | 'on';

const SW_URL = '/sw.js';
/** Never let a slow service worker hold up sign-out or a page. */
const STEP_TIMEOUT_MS = 4_000;

function withTimeout<T>(promise: Promise<T>, ms = STEP_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** The key the browser needs to subscribe; null when push is off on the server. */
export async function fetchPublicKey(): Promise<string | null> {
  return (await api.get<{ publicKey: string | null }>('/push/public-key')).data.publicKey;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await withTimeout(navigator.serviceWorker.getRegistration('/'));
  if (!registration) return null;
  return withTimeout(registration.pushManager.getSubscription());
}

/** Where this device stands. `publicKey` comes from `fetchPublicKey` (fetched once by the caller). */
export async function getPushState(publicKey: string | null): Promise<PushState> {
  if (isAppleMobile() && !isStandalone()) return 'needs-install';
  if (!pushSupported()) return 'unsupported';
  if (!publicKey) return 'server-off';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  try {
    return (await currentSubscription()) ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

/** base64url VAPID key -> the bytes PushManager.subscribe expects */
export function urlBase64ToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = `${base64url}${'='.repeat((4 - (base64url.length % 4)) % 4)}`;
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Asks for permission (call from a tap), subscribes this device and saves it for the signed-in
 * user. Returns the new state.
 */
export async function enablePush(publicKey: string): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  // First, while the tap still counts: iOS refuses the question after other async work.
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'off';

  const registration = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
  await withTimeout(navigator.serviceWorker.ready, 10_000);
  const key = urlBase64ToBytes(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  try {
    subscription ??= await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
  } catch {
    // Made with an older server key: start again with the current one.
    await subscription?.unsubscribe();
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
  }
  await api.post('/push/subscriptions', subscription.toJSON());
  return 'on';
}

/**
 * Stops push on this device: removes it from the user's account and from the browser. Best
 * effort and quick, so it can run on sign-out (a shared phone must not keep getting the previous
 * person's notifications).
 */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  let subscription: PushSubscription | null = null;
  try {
    subscription = await currentSubscription();
  } catch {
    return;
  }
  if (!subscription) return;
  try {
    await withTimeout(
      api.delete('/push/subscriptions', { data: { endpoint: subscription.endpoint } }),
    );
  } catch {
    /* the browser side below still stops it */
  }
  try {
    await withTimeout(subscription.unsubscribe());
  } catch {
    /* nothing more to do */
  }
}

/**
 * On app start: when this device already has a subscription, make sure the server has it for
 * the signed-in user (it may have been rotated, or saved for another account). Never asks.
 */
export async function syncPush(): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  try {
    const subscription = await currentSubscription();
    if (subscription) await api.post('/push/subscriptions', subscription.toJSON());
  } catch {
    /* next start tries again */
  }
}
