import { Suspense } from 'react';
import { FullPageLoader } from '@/auth/guards';
import { ResetPasswordPage } from '@/features/login/ResetPasswordPage';

export const metadata = { title: 'Reset password · Leave & WFH Portal' };

export default function Page() {
  return (
    <Suspense fallback={<FullPageLoader />}>
      <ResetPasswordPage />
    </Suspense>
  );
}
