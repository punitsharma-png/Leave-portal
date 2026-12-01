'use client';

import { RequirePermission } from '@/auth/guards';
import { DashboardPage } from '@/features/dashboard/DashboardPage';

/** Employee or Staff dashboard, by permission. */
export default function Page() {
  return (
    <RequirePermission permission={'dashboard.view'}>
      <DashboardPage />
    </RequirePermission>
  );
}
