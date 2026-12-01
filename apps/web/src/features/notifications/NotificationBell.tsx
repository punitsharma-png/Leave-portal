'use client';

import { Bell, BellOff, CheckCheck, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  badgeLabel,
  BELL_LIMIT,
  type NotificationItem,
  useMarkAllRead,
  useMarkRead,
  useNotificationList,
  useUnreadCount,
} from './api';
import { NotificationRow } from './NotificationRow';
import { POLL_FALLBACK_MS, useNotificationsLive } from './NotificationStream';

/** Opening a notification marks it read and goes to its link. */
export function useOpenNotification(after?: () => void) {
  const router = useRouter();
  const markRead = useMarkRead();
  return (item: NotificationItem) => {
    if (!item.isRead) markRead.mutate(item.id);
    after?.();
    if (item.link) router.push(item.link);
  };
}

export function NotificationBell() {
  const live = useNotificationsLive();
  const count = useUnreadCount(live ? false : POLL_FALLBACK_MS);
  const [open, setOpen] = useState(false);
  const unread = count.data ?? 0;
  const label = unread === 0 ? 'Notifications' : `Notifications, ${unread} unread`;

  return (
    <>
      {/* Announced politely when the count changes. */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {unread === 0 ? '' : `${unread} unread notification${unread === 1 ? '' : 's'}`}
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={label}
            className="relative flex size-11 items-center justify-center rounded-full text-body hover:bg-muted hover:text-ink"
          >
            <Bell className="size-5" aria-hidden />
            {unread > 0 && (
              <span
                className="absolute top-1.5 right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] leading-none font-semibold text-primary-foreground tabular ring-2 ring-white"
                aria-hidden
              >
                {badgeLabel(unread)}
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={8}
          className="w-[min(24rem,calc(100vw-2rem))] p-0"
          aria-label="Notifications"
        >
          {open && <BellPanel unread={unread} onClose={() => setOpen(false)} />}
        </PopoverContent>
      </Popover>
    </>
  );
}

function BellPanel({ unread, onClose }: { unread: number; onClose: () => void }) {
  const list = useNotificationList('all', BELL_LIMIT);
  const markAll = useMarkAllRead();
  const openItem = useOpenNotification(onClose);
  const items = list.data?.pages[0]?.items ?? [];

  return (
    <div className="flex max-h-[min(32rem,calc(100dvh-6rem))] flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <h2 className="text-sm font-semibold">Notifications</h2>
        <Button
          variant="ghost"
          size="sm"
          className="-mr-2 h-11"
          disabled={unread === 0 || markAll.isPending}
          onClick={() => markAll.mutate()}
        >
          {markAll.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <CheckCheck />}
          Mark all as read
        </Button>
      </div>
      {list.isPending ? (
        <div className="space-y-2 p-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : list.isError ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          Could not load notifications.
        </p>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <BellOff className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium text-ink">You are all caught up</p>
          <p className="text-sm text-muted-foreground">New notifications appear here.</p>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <ul className="space-y-0.5 p-1.5" aria-label="Latest notifications">
            {items.map((item) => (
              <li key={item.id}>
                <NotificationRow item={item} onOpen={openItem} compact />
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
      <div className="border-t p-1.5">
        <Link
          href="/notifications"
          onClick={onClose}
          className={cn(
            'flex h-11 items-center justify-center rounded-md text-sm font-medium text-primary hover:bg-secondary',
          )}
        >
          See all
        </Link>
      </div>
    </div>
  );
}
