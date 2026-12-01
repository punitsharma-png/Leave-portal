'use client';

import { RequirePermission } from '@/auth/guards';
import { PresencePage } from '@/features/presence/PresencePage';

/** Who is in office / WFH / on leave; filters live in the URL. */
export default function Page() {
  return (
    <RequirePermission permission={'dashboard.view'}>
      <PresencePage />
    </RequirePermission>
  );
}
