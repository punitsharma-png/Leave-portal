import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface NotificationItem {
  id: string;
  /** event name, e.g. "request.approved" */
  type: string;
  title: string;
  message: string;
  /** in-app path to open */
  link: string | null;
  kind: 'direct' | 'announcement';
  isRead: boolean;
  createdAt: string;
}

export interface NotificationPage {
  items: NotificationItem[];
  nextCursor: string | null;
}

export type ListFilter = 'all' | 'unread';

export const notificationKeys = {
  all: ['notifications'] as const,
  count: ['notifications', 'unread-count'] as const,
  list: (filter: ListFilter, limit: number) => ['notifications', 'list', filter, limit] as const,
};

/** The bell shows the latest 10; the page loads 20 at a time. */
export const BELL_LIMIT = 10;
export const PAGE_LIMIT = 20;

/** "99+" above 99. */
export function badgeLabel(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export function useUnreadCount(pollMs: number | false) {
  return useQuery({
    queryKey: notificationKeys.count,
    queryFn: async () =>
      (await api.get<{ count: number }>('/notifications/unread-count')).data.count,
    refetchInterval: pollMs,
    staleTime: 15_000,
  });
}

export function useNotificationList(filter: ListFilter, limit: number) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(filter, limit),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (filter === 'unread') params.set('unread', 'true');
      if (pageParam) params.set('cursor', pageParam);
      return (await api.get<NotificationPage>(`/notifications?${params.toString()}`)).data;
    },
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 15_000,
  });
}

type ListCache = InfiniteData<NotificationPage, string | null>;

/** Applies `update` to every cached item (bell and page lists), keeping the caches consistent. */
function updateCachedItems(
  client: QueryClient,
  update: (item: NotificationItem) => NotificationItem,
): void {
  client.setQueriesData<ListCache>({ queryKey: [...notificationKeys.all, 'list'] }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((p) => ({ ...p, items: p.items.map(update) })),
        }
      : data,
  );
}

/** A live notification: count +1 and prepend it to the first page of each cached list. */
export function addLiveNotification(client: QueryClient, item: NotificationItem): void {
  client.setQueryData<number>(notificationKeys.count, (c) => (c ?? 0) + 1);
  client.setQueriesData<ListCache>({ queryKey: [...notificationKeys.all, 'list'] }, (data) => {
    const first = data?.pages[0];
    if (!data || !first) return data;
    if (data.pages.some((p) => p.items.some((i) => i.id === item.id))) return data;
    return {
      ...data,
      pages: [{ ...first, items: [item, ...first.items] }, ...data.pages.slice(1)],
    };
  });
}

export function useMarkRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.post<NotificationItem>(`/notifications/${id}/read`)).data,
    onMutate: (id) => {
      let changed = false;
      updateCachedItems(client, (i) => {
        if (i.id !== id || i.isRead) return i;
        changed = true;
        return { ...i, isRead: true };
      });
      if (changed)
        client.setQueryData<number>(notificationKeys.count, (c) => Math.max(0, (c ?? 1) - 1));
    },
    onSettled: () => void client.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

export function useMarkAllRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ updated: number }>('/notifications/read-all')).data,
    onMutate: () => {
      updateCachedItems(client, (i) => (i.isRead ? i : { ...i, isRead: true }));
      client.setQueryData<number>(notificationKeys.count, 0);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}
