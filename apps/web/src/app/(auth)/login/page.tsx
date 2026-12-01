import { Suspense } from 'react';
import { FullPageLoader } from '@/auth/guards';
import { LoginPage } from '@/features/login/LoginPage';

export const metadata = { title: 'Sign in · Leave & WFH Portal' };

export default function Page() {
  return (
    <Suspense fallback={<FullPageLoader />}>
      <LoginPage />
    </Suspense>
  );
}
