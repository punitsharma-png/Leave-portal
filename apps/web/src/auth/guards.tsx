'use client';

import { Loader2, ShieldOff } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { Permission } from '@/lib/types';
import { useAuth } from './AuthProvider';
import { homePath } from './navigation';

export function FullPageLoader() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background" role="status">
      <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
      <span className="sr-only">Loading</span>
    </div>
  );
}

/** Signed-in users only; remembers where they were going (?next=). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  useEffect(() => {
    if (!loading && !user) {
      const query = search.toString();
      const next = `${pathname}${query ? `?${query}` : ''}`;
      router.replace(`/login?next=${encodeURIComponent(next)}`);
    } else if (!loading && user?.mustChangePassword && pathname !== '/profile') {
      router.replace('/profile?forcePasswordChange=1');
    }
  }, [loading, user, pathname, search, router]);

  if (loading || !user) return <FullPageLoader />;
  return <>{children}</>;
}

export function NoAccess() {
  const { user } = useAuth();
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <ShieldOff className="size-10 text-muted-foreground" aria-hidden />
        <h2 className="text-lg font-semibold">You don&apos;t have access to this page</h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          Ask an administrator if you think you should.
        </p>
        <Button asChild variant="outline" className="mt-2 h-11">
          <Link href={homePath(user?.permissions ?? [])}>Go to my home page</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * Hides a page from users without (any of) the permission(s); with `redirect`, sends them home
 * instead (used by /apply, which HR and Admin staff accounts never see). The API enforces the
 * same rules.
 */
export function RequirePermission({
  permission,
  redirect = false,
  children,
}: {
  permission: Permission | Permission[];
  redirect?: boolean;
  children: ReactNode;
}) {
  const { can, user } = useAuth();
  const router = useRouter();
  const anyOf = Array.isArray(permission) ? permission : [permission];
  const allowed = anyOf.some((p) => can(p));

  useEffect(() => {
    if (!allowed && redirect && user) router.replace(homePath(user.permissions));
  }, [allowed, redirect, user, router]);

  if (allowed) return <>{children}</>;
  if (redirect) return <FullPageLoader />;
  return <NoAccess />;
}
