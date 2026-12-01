'use client';

import { BellOff, CheckCheck, Loader2 } from 'lucide-react';
import { EmptyState, PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUrlFilters } from '@/lib/url';
import {
  type ListFilter,
  PAGE_LIMIT,
  useMarkAllRead,
  useNotificationList,
  useUnreadCount,
} from './api';
import { useOpenNotification } from './NotificationBell';
import { NotificationRow } from './NotificationRow';
import { POLL_FALLBACK_MS, useNotificationsLive } from './NotificationStream';

/** All my notifications: All / Unread tabs (in the URL), "Load more" pagination. */
export function NotificationsPage() {
  const { values, set } = useUrlFilters(['tab'] as const);
  const filter: ListFilter = values.tab === 'unread' ? 'unread' : 'all';
  const live = useNotificationsLive();
  const count = useUnreadCount(live ? false : POLL_FALLBACK_MS);
  const list = useNotificationList(filter, PAGE_LIMIT);
  const markAll = useMarkAllRead();
  const openItem = useOpenNotification();
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = count.data ?? 0;

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Requests, decisions and announcements that concern you."
        actions={
          <Button
            variant="outline"
            className="h-11"
            disabled={unread === 0 || markAll.isPending}
            onClick={() => markAll.mutate()}
          >
            {markAll.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <CheckCheck />}
            Mark all as read
          </Button>
        }
      />
      <Card>
        <CardContent className="space-y-3">
          <Tabs
            value={filter}
            onValueChange={(v) => set({ tab: v === 'unread' ? 'unread' : null })}
          >
            <TabsList className="h-11">
              <TabsTrigger value="all" className="px-4">
                All
              </TabsTrigger>
              <TabsTrigger value="unread" className="px-4">
                Unread{unread > 0 ? ` (${unread})` : ''}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {list.isPending ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : list.isError ? (
            <EmptyState
              icon={BellOff}
              title="Could not load notifications"
              description="Please try again."
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={BellOff}
              title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
              description={
                filter === 'unread'
                  ? 'You have read everything.'
                  : 'Decisions on your requests and new requests to review appear here.'
              }
            />
          ) : (
            <>
              <ul className="divide-y" aria-label="Notifications">
                {items.map((item) => (
                  <li key={item.id} className="py-0.5">
                    <NotificationRow item={item} onOpen={openItem} />
                  </li>
                ))}
              </ul>
              {list.hasNextPage && (
                <div className="flex justify-center pt-2">
                  <Button
                    variant="outline"
                    className="h-11"
                    disabled={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                  >
                    {list.isFetchingNextPage && <Loader2 className="animate-spin" aria-hidden />}
                    Load more
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
