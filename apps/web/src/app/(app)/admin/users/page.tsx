'use client';

import { RequirePermission } from '@/auth/guards';
import { UsersPage } from '@/features/users/UsersPage';

/** Admin: users, linked accounts and balances. */
export default function Page() {
  return (
    <RequirePermission permission={'users.manage'}>
      <UsersPage />
    </RequirePermission>
  );
}
