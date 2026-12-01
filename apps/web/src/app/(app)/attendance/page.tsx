'use client';

import { RequirePermission } from '@/auth/guards';
import { AttendancePage } from '@/features/attendance/AttendancePage';

export default function Page() {
  return (
    <RequirePermission permission={['attendance.mark', 'attendance.view_all']}>
      <AttendancePage />
    </RequirePermission>
  );
}
