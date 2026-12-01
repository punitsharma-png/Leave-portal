import { vi } from 'vitest';

/**
 * In-memory stand-in for next/navigation (registered in setup.ts). Tests set the current URL
 * with `setLocation`; `router.push/replace` update it and are spies for assertions.
 */
export const nav = {
  pathname: '/',
  search: new URLSearchParams(),
};

export function setLocation(url: string): void {
  const [path, query = ''] = url.split('?');
  nav.pathname = path || '/';
  nav.search = new URLSearchParams(query);
}

export const router = {
  push: vi.fn((url: string) => setLocation(url)),
  replace: vi.fn((url: string) => setLocation(url)),
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  prefetch: vi.fn(),
};

export function resetNavigation(): void {
  setLocation('/');
  for (const fn of Object.values(router)) fn.mockClear();
}
