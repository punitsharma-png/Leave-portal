'use client';

import { useSyncExternalStore } from 'react';

/** Live result of a CSS media query (false on the server and where matchMedia is missing). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => (typeof window !== 'undefined' && window.matchMedia?.(query).matches) || false,
    () => false,
  );
}

/** A mouse or trackpad: hover cards on desktop, tap popovers on touch screens. */
export const useCanHover = (): boolean => useMediaQuery('(hover: hover) and (pointer: fine)');
