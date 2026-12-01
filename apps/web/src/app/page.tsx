'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { FullPageLoader } from '@/auth/guards';
import { homePath } from '@/auth/navigation';

/** "/" sends people to their first page (the proxy already sent signed-out visitors to /login). */
export default function Home() {
  const { user, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!loading) router.replace(user ? homePath(user.permissions) : '/login');
  }, [loading, user, router]);
  return <FullPageLoader />;
}
