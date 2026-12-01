'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';

/** "/approvals" + { status: 'PENDING' } -> "/approvals?status=PENDING" (empty values dropped). */
export function hrefWith(
  path: string,
  query: Record<string, string | undefined | null> = {},
): string {
  const qs = new URLSearchParams(
    Object.entries(query).filter(
      (e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '',
    ),
  ).toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * List filters live in the URL search params, so every dashboard number can deep-link to a
 * filtered list and a filtered view can be shared or bookmarked.
 */
export function useUrlFilters<K extends string>(keys: readonly K[]) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  const values = Object.fromEntries(keys.map((k) => [k, search.get(k) ?? ''])) as Record<K, string>;

  const set = useCallback(
    (patch: Partial<Record<K, string | null>>) => {
      const next = new URLSearchParams(search.toString());
      for (const [k, v] of Object.entries(patch) as [K, string | null | undefined][]) {
        if (v === null || v === undefined || v === '') next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, search],
  );

  return { values, set };
}
