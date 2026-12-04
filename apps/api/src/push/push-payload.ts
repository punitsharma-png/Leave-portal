import type { Notification } from '@prisma/client';

/** What the service worker receives (encrypted end to end by Web Push). */
export interface PushPayload {
  title: string;
  body: string;
  /** in-app path opened when the notification is tapped */
  url: string;
  /** the notification id: the phone replaces, never repeats, a message with the same tag */
  tag: string;
  /** unread count for the app-icon badge */
  unread: number;
  /** event name, e.g. "request.approved" */
  type: string;
}

/** Push services accept about 4 KB per message; the text is short, this is only a guard. */
const MAX_BODY = 1000;

/** Only an in-app path ("/approvals?..."): never another site. */
export function safePushUrl(link: string | null): string {
  return link && link.startsWith('/') && !link.startsWith('//') ? link : '/notifications';
}

export function buildPushPayload(
  n: Pick<Notification, 'id' | 'type' | 'title' | 'message' | 'link'>,
  unread: number,
): PushPayload {
  return {
    title: n.title,
    body: n.message.length > MAX_BODY ? `${n.message.slice(0, MAX_BODY - 1)}…` : n.message,
    url: safePushUrl(n.link),
    tag: n.id,
    unread,
    type: n.type,
  };
}

/**
 * The browser push services the API will send to. The endpoint comes from the browser, so it is
 * checked: the API must never be made to POST to an arbitrary (for example internal) address.
 *  - Chrome, Edge on Android, Samsung Internet, Opera: Firebase Cloud Messaging
 *  - Safari on iPhone, iPad and Mac: Apple
 *  - Firefox: Mozilla
 *  - Edge on Windows: Windows Push Notification Services
 */
export function isPushServiceEndpoint(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return (
    host === 'fcm.googleapis.com' ||
    host === 'android.googleapis.com' ||
    host.endsWith('.push.apple.com') ||
    host.endsWith('.push.services.mozilla.com') ||
    host.endsWith('.notify.windows.com')
  );
}
