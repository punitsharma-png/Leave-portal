'use client';

import { RequirePermission } from '@/auth/guards';
import { HolidaysPage } from '@/features/holidays/HolidaysPage';

/** Company holiday calendar. */
export default function Page() {
  return (
    <RequirePermission permission={'holidays.manage'}>
      <HolidaysPage />
    </RequirePermission>
  );
}
