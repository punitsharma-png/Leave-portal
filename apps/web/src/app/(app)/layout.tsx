'use client';

import { type ReactNode, Suspense } from 'react';
import { FullPageLoader, RequireAuth } from '@/auth/guards';
import { AppShell } from '@/components/layout/AppShell';

/** Every signed-in page: auth guard + sidebar / bottom-bar shell. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<FullPageLoader />}>
      <RequireAuth>
        <AppShell>{children}</AppShell>
      </RequireAuth>
    </Suspense>
  );
}
