'use client';

import { RequirePermission } from '@/auth/guards';
import { EmailLogPage } from '@/features/email/EmailLogPage';

/** Admin: the email log (status, recipients, attempts, errors, retry). */
export default function Page() {
  return (
    <RequirePermission permission={'settings.manage'}>
      <EmailLogPage />
    </RequirePermission>
  );
}
