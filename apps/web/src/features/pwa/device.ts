/** Device checks and the 30-day "Not now" memory shared by the install and notification cards. */

export const SNOOZE_DAYS = 30;
const SNOOZE_MS = SNOOZE_DAYS * 24 * 60 * 60 * 1000;

/** Already running as the installed app (Android, desktop, or iOS home screen). */
export function isStandalone(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

/** iPhone, iPod or iPad. iPadOS reports itself as a Mac, but a Mac has no touch screen. */
export function isAppleMobile(): boolean {
  const { userAgent, maxTouchPoints } = window.navigator;
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** Storage can be missing (private mode): then the card simply shows again next time. */
export function isSnoozed(key: string, now: number = Date.now()): boolean {
  try {
    const at = Number(window.localStorage.getItem(key));
    return at > 0 && now - at < SNOOZE_MS;
  } catch {
    return false;
  }
}

export function snooze(key: string): void {
  try {
    window.localStorage.setItem(key, String(Date.now()));
  } catch {
    /* in memory only: hidden for this visit */
  }
}
