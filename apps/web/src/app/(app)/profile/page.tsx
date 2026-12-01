'use client';

import { Suspense } from 'react';
import { FullPageLoader } from '@/auth/guards';
import { ProfilePage } from '@/features/profile/ProfilePage';

export default function Page() {
  return (
    <Suspense fallback={<FullPageLoader />}>
      <ProfilePage />
    </Suspense>
  );
}
