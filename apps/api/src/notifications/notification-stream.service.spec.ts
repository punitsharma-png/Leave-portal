import type { MessageEvent } from '@nestjs/common';
import type { RedisService } from '../queue/redis.service';
import {
  HEARTBEAT_MS,
  NotificationStreamService,
  STREAM_EVENTS,
} from './notification-stream.service';

/** In-memory stand-in for RedisService pub/sub. */
class FakeRedis {
  readonly handlers = new Map<string, Set<(m: string) => void>>();
  subscribe(channel: string, handler: (m: string) => void): () => Promise<void> {
    const set = this.handlers.get(channel) ?? new Set();
    set.add(handler);
    this.handlers.set(channel, set);
    return () => {
      set.delete(handler);
      if (set.size === 0) this.handlers.delete(channel);
      return Promise.resolve();
    };
  }
  emit(channel: string, message: string): void {
    for (const h of this.handlers.get(channel) ?? []) h(message);
  }
}

const live = {
  id: 'n1',
  type: 'request.approved',
  title: 'Leave approved',
  message: 'Your Casual leave was approved.',
  link: '/apply',
  kind: 'direct',
  isRead: false,
  createdAt: '2026-12-01T10:00:00.000Z',
};

describe('NotificationStreamService.stream', () => {
  let redis: FakeRedis;
  let service: NotificationStreamService;

  beforeEach(() => {
    jest.useFakeTimers();
    redis = new FakeRedis();
    service = new NotificationStreamService(redis as unknown as RedisService);
  });
  afterEach(() => jest.useRealTimers());

  it('sends ready, then only this user’s valid messages, and heartbeats', () => {
    const seen: MessageEvent[] = [];
    const sub = service.stream('u1', null).subscribe((e) => seen.push(e));

    redis.emit('notif:user:u1', JSON.stringify(live));
    redis.emit('notif:user:u2', JSON.stringify({ ...live, id: 'other' }));
    redis.emit('notif:user:u1', 'not json');
    redis.emit('notif:user:u1', JSON.stringify({ id: 'n2' })); // wrong shape
    jest.advanceTimersByTime(HEARTBEAT_MS);

    expect(seen.map((e) => e.type)).toEqual([
      STREAM_EVENTS.READY,
      STREAM_EVENTS.NOTIFICATION,
      STREAM_EVENTS.HEARTBEAT,
    ]);
    expect(seen[1]?.data).toEqual(live);
    sub.unsubscribe();
  });

  it('ends with session-expired when the access token runs out', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const seen: MessageEvent[] = [];
    let completed = false;
    service
      .stream('u1', new Date(now.getTime() + 60_000), now)
      .subscribe({ next: (e) => seen.push(e), complete: () => (completed = true) });

    jest.advanceTimersByTime(59_999);
    expect(completed).toBe(false);
    jest.advanceTimersByTime(1);
    expect(seen[seen.length - 1]?.type).toBe(STREAM_EVENTS.SESSION_EXPIRED);
    expect(completed).toBe(true);
    expect(redis.handlers.size).toBe(0); // subscription released
  });

  it('releases the subscription and timers when the client disconnects', () => {
    const seen: MessageEvent[] = [];
    const sub = service.stream('u1', null).subscribe((e) => seen.push(e));
    expect(redis.handlers.has('notif:user:u1')).toBe(true);
    sub.unsubscribe();
    expect(redis.handlers.size).toBe(0);
    jest.advanceTimersByTime(HEARTBEAT_MS * 3);
    expect(seen.map((e) => e.type)).toEqual([STREAM_EVENTS.READY]);
  });
});
