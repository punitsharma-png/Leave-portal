'use client';

import { NotificationsPage } from '@/features/notifications/NotificationsPage';

/** Every signed-in user has notifications; the API scopes them to the current user. */
export default function Page() {
  return <NotificationsPage />;
}
