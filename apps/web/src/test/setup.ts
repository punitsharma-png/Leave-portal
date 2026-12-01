import * as matchers from '@testing-library/jest-dom/matchers';
import { cleanup } from '@testing-library/react';
import { createElement, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { afterEach, expect, vi } from 'vitest';
import { nav, resetNavigation, router } from './navigation';

// Registered explicitly (rather than '@testing-library/jest-dom/vitest') because npm hoists
// jest-dom to the repo root while vitest lives in this workspace.
expect.extend(matchers);
afterEach(() => {
  cleanup();
  resetNavigation();
});

// Next's router hooks need the App Router at runtime; tests drive an in-memory location instead.
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => nav.pathname,
  useSearchParams: () => nav.search,
  redirect: (url: string) => router.replace(url),
}));

// next/link renders a plain anchor in tests.
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: { href: string | { pathname?: string }; children?: ReactNode } & Omit<
    AnchorHTMLAttributes<HTMLAnchorElement>,
    'href'
  >) =>
    createElement(
      'a',
      { href: typeof href === 'string' ? href : (href.pathname ?? '/'), ...rest },
      children,
    ),
}));

// jsdom lacks ResizeObserver (Radix positioning) and matchMedia.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver ??= ResizeObserverStub;
if (typeof window !== 'undefined') {
  // Radix Select / Popover use pointer capture and scrollIntoView, which jsdom lacks.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}
