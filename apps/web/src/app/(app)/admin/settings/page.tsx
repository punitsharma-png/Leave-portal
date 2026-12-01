'use client';

import { RequirePermission } from '@/auth/guards';
import { SettingsPage } from '@/features/settings/SettingsPage';

/** Admin: business rules, leave types, rollover. */
export default function Page() {
  return (
    <RequirePermission permission={'settings.manage'}>
      <SettingsPage />
    </RequirePermission>
  );
}
