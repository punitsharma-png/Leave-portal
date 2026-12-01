'use client';

import { RequirePermission } from '@/auth/guards';
import { ApplyPage } from '@/features/apply/ApplyPage';

/** Employees only: HR and Admin staff accounts are redirected away. */
export default function Page() {
  return (
    <RequirePermission permission={'leave.apply'} redirect>
      <ApplyPage />
    </RequirePermission>
  );
}
