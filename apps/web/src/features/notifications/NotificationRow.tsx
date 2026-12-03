'use client';

import { formatDistanceStrict } from 'date-fns';
import { serverNow } from '@/lib/time';
import {
  AlarmClock,
  Ban,
  Bell,
  CalendarRange,
  CheckCircle2,
  Inbox,
  type LucideIcon,
  Megaphone,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { NotificationItem } from './api';

const ICONS: Record<string, { icon: LucideIcon; className: string }> = {
  'request.submitted': { icon: Inbox, className: 'text-pending' },
  'request.approved': { icon: CheckCircle2, className: 'text-approved' },
  'request.rejected': { icon: XCircle, className: 'text-primary' },
  'request.cancelled': { icon: Ban, className: 'text-muted-foreground' },
  'plan.submitted': { icon: CalendarRange, className: 'text-pending' },
  'plan.approved': { icon: CheckCircle2, className: 'text-approved' },
  'plan.auto_approved': { icon: CheckCircle2, className: 'text-approved' },
  'plan.rejected': { icon: XCircle, className: 'text-primary' },
  'plan.cancelled': { icon: Ban, className: 'text-muted-foreground' },
  'plan.auto_approval_reminder': { icon: AlarmClock, className: 'text-pending' },
  'plan.auto_approval_skipped': { icon: TriangleAlert, className: 'text-pending' },
  'compoff.submitted': { icon: Inbox, className: 'text-pending' },
  'compoff.approved': { icon: CheckCircle2, className: 'text-approved' },
  'compoff.rejected': { icon: XCircle, className: 'text-primary' },
};

export function iconFor(item: Pick<NotificationItem, 'type' | 'kind'>): {
  icon: LucideIcon;
  className: string;
} {
  if (item.kind === 'announcement') return { icon: Megaphone, className: 'text-wfh' };
  return ICONS[item.type] ?? { icon: Bell, className: 'text-muted-foreground' };
}

export function relativeTime(iso: string, now: Date = serverNow()): string {
  const date = new Date(iso);
  if (now.getTime() - date.getTime() < 60_000) return 'just now';
  return `${formatDistanceStrict(date, now)} ago`;
}

/** One notification as a full-width button: opens its link and marks it read. */
export function NotificationRow({
  item,
  onOpen,
  compact = false,
}: {
  item: NotificationItem;
  onOpen: (item: NotificationItem) => void;
  compact?: boolean;
}) {
  const { icon: Icon, className } = iconFor(item);
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className={cn(
        'flex w-full min-h-14 items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:ring-offset-0',
        !item.isRead && 'bg-secondary/60',
      )}
    >
      <Icon className={cn('mt-0.5 size-5 shrink-0', className)} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-2">
          <span className={cn('text-sm text-ink', !item.isRead && 'font-semibold')}>
            {item.title}
          </span>
          <time
            dateTime={item.createdAt}
            className="shrink-0 pt-0.5 text-xs whitespace-nowrap text-muted-foreground"
          >
            {relativeTime(item.createdAt)}
          </time>
        </span>
        <span className={cn('mt-0.5 block text-sm text-body', compact && 'line-clamp-2')}>
          {item.message}
        </span>
      </span>
      {!item.isRead && (
        <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" aria-hidden />
      )}
      <span className="sr-only">{item.isRead ? '' : ' (unread)'}</span>
    </button>
  );
}
