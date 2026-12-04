import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallPrompt, SNOOZE_KEY } from './InstallPrompt';

const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const DAY = 24 * 60 * 60 * 1000;

function device(userAgent: string, touchPoints = 0, standalone = false) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  // jsdom has no maxTouchPoints, so it is defined (and removed again in afterEach)
  Object.defineProperty(window.navigator, 'maxTouchPoints', {
    configurable: true,
    get: () => touchPoints,
  });
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: standalone && query.includes('standalone'),
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

/** What Chrome fires when the app can be installed. */
function offerInstall(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  const prompt = vi.fn(() => Promise.resolve());
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome, platform: 'web' }) });
  act(() => {
    window.dispatchEvent(event);
  });
  return { event, prompt };
}

/** In-memory Storage: under Node 26, `localStorage` is Node's own (empty unless configured). */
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
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window.navigator, 'maxTouchPoints');
});

describe('InstallPrompt', () => {
  it('shows nothing until the browser offers installation', () => {
    device(ANDROID);
    render(<InstallPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Android: shows the card, keeps the browser bar away, and installs on Install', async () => {
    device(ANDROID, 5);
    render(<InstallPrompt />);
    const { event, prompt } = offerInstall('accepted');

    expect(event.defaultPrevented).toBe(true);
    const card = screen.getByRole('dialog', { name: 'Install Leave Portal' });
    expect(card).toHaveTextContent('Add it to your home screen');
    await userEvent.click(screen.getByRole('button', { name: /Install/ }));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(SNOOZE_KEY)).toBeNull();
  });

  it('declining the browser prompt snoozes the card', async () => {
    device(ANDROID, 5);
    render(<InstallPrompt />);
    offerInstall('dismissed');
    await userEvent.click(screen.getByRole('button', { name: /Install/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(SNOOZE_KEY)).not.toBeNull();
  });

  it('hides when the app gets installed another way', () => {
    device(ANDROID, 5);
    render(<InstallPrompt />);
    offerInstall();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('appinstalled'));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('iPhone: explains Add to Home Screen, with no Install button', () => {
    device(IPHONE, 5);
    render(<InstallPrompt />);
    const card = screen.getByRole('dialog', { name: 'Install Leave Portal' });
    expect(card).toHaveTextContent('Tap the Share button');
    expect(card).toHaveTextContent('Add to Home Screen');
    expect(screen.queryByRole('button', { name: /Install/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
  });

  it('iPad that reports itself as a Mac is treated as an iPad; a real Mac is not', () => {
    device(MAC, 5);
    const { unmount } = render(<InstallPrompt />);
    expect(screen.getByRole('dialog')).toHaveTextContent('Add to Home Screen');
    unmount();
    vi.restoreAllMocks();

    device(MAC, 0);
    render(<InstallPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('never shows inside the installed app', () => {
    device(IPHONE, 5, true);
    render(<InstallPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    vi.restoreAllMocks();
    device(ANDROID, 5, true);
    render(<InstallPrompt />);
    offerInstall();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Not now hides it for 30 days, then it comes back', async () => {
    device(IPHONE, 5);
    const { unmount } = render(<InstallPrompt />);
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    unmount();

    const snoozedAt = Number(window.localStorage.getItem(SNOOZE_KEY));
    vi.spyOn(Date, 'now').mockReturnValue(snoozedAt + 29 * DAY);
    const second = render(<InstallPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    second.unmount();

    vi.spyOn(Date, 'now').mockReturnValue(snoozedAt + 31 * DAY);
    render(<InstallPrompt />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('still works when storage is unavailable (private mode)', async () => {
    device(IPHONE, 5);
    vi.spyOn(storage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<InstallPrompt />);
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
