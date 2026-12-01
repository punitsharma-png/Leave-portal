'use client';

import { RequirePermission } from '@/auth/guards';
import { RolesPage } from '@/features/roles/RolesPage';

/** Admin: roles and permissions. */
export default function Page() {
  return (
    <RequirePermission permission={'roles.manage'}>
      <RolesPage />
    </RequirePermission>
  );
}
