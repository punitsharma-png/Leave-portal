'use client';

import { RequirePermission } from '@/auth/guards';
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage';

/** Requests this user may decide (routing-aware). */
export default function Page() {
  return (
    <RequirePermission permission={'approvals.manage'}>
      <ApprovalsPage />
    </RequirePermission>
  );
}
