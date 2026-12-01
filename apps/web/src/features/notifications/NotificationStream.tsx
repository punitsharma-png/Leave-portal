'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { addLiveNotification, type NotificationItem, notificationKeys } from './api';

/** Unread count is polled at this rate while the live stream is down. */
export const POLL_FALLBACK_MS = 60_000;
const MAX_BACKOFF_MS = 60_000;

const LiveContext = createContext(false);

/** True while the live stream is connected (the bell stops polling). */
export function useNotificationsLive(): boolean {
  return useContext(LiveContext);
}

export function isNotificationItem(value: unknown): value is NotificationItem {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.type === 'string' &&
    typeof v.title === 'string' &&
    typeof v.message === 'string' &&
    (typeof v.link === 'string' || v.link === null) &&
    (v.kind === 'direct' || v.kind === 'announcement') &&
    typeof v.isRead === 'boolean' &&
    typeof v.createdAt === 'string'
  );
}

/**
 * One EventSource per signed-in tab (mounted by the app shell). New notifications bump the badge,
 * are prepended to the cached lists and shown as a toast. When the stream fails, the bell falls
 * back to polling every 60 s; on (re)connect everything is refetched. When the access token
 * expires the server ends the stream: the session is refreshed and the stream reopened.
 */
export function NotificationStream({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const router = useRouter();
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.EventSource === 'undefined') return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let stopped = false;

    const reopenLater = (refreshFirst: boolean) => {
      source?.close();
      source = null;
      setLive(false);
      if (stopped) return;
      const delay = Math.min(1_000 * 2 ** failures, MAX_BACKOFF_MS);
      failures += 1;
      retry = setTimeout(async () => {
        if (refreshFirst) {
          try {
            await api.post('/auth/refresh');
          } catch {
            // Signed out: the next normal request sends the user to login; keep polling meanwhile.
          }
        }
        open();
      }, delay);
    };

    const open = () => {
      if (stopped) return;
      const es = new EventSource('/api/notifications/stream', { withCredentials: true });
      source = es;
      es.addEventListener('ready', () => {
        failures = 0;
        setLive(true);
        // Anything missed while disconnected.
        void client.invalidateQueries({ queryKey: notificationKeys.all });
      });
      es.addEventListener('notification', (e: MessageEvent<string>) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(e.data);
        } catch {
          return;
        }
        if (!isNotificationItem(parsed)) return;
        const item = parsed;
        addLiveNotification(client, item);
        // The event usually means something changed (a decision, a new request): refresh the
        // lists it affects so they never show stale data until the next reload.
        for (const queryKey of [
          ['leave-plans'],
          qk.myRequests,
          qk.approvals,
          qk.dashboard,
          qk.calendarAll,
          ['balances'],
        ]) {
          void client.invalidateQueries({ queryKey });
        }
        toast(item.title, {
          description: item.message,
          action: item.link
            ? { label: 'Open', onClick: () => router.push(item.link ?? '/notifications') }
            : undefined,
        });
      });
      es.addEventListener('session-expired', () => reopenLater(true));
      es.onerror = () => {
        setLive(false);
        // CONNECTING: the browser retries by itself. CLOSED: the server refused (e.g. 401).
        if (es.readyState === EventSource.CLOSED) reopenLater(true);
      };
    };

    open();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      source?.close();
    };
  }, [client, router]);

  return <LiveContext.Provider value={live}>{children}</LiveContext.Provider>;
}
