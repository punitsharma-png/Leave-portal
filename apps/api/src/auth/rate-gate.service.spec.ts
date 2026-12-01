import type { RedisService } from '../queue/redis.service';
import { RateGate } from './rate-gate.service';

const queue = { prefix: 'test', runWorkers: false };

/** A Redis whose commands behave like INCR / EXPIRE in memory. */
function fakeRedis() {
  const counts = new Map<string, number>();
  return {
    client: {
      incr: (key: string) =>
        Promise.resolve(counts.set(key, (counts.get(key) ?? 0) + 1).get(key) as number),
      expire: () => Promise.resolve(1),
      keys: (pattern: string) =>
        Promise.resolve([...counts.keys()].filter((k) => k.startsWith(pattern.replace('*', '')))),
      del: (...keys: string[]) => Promise.resolve(keys.forEach((k) => counts.delete(k))),
    },
  } as unknown as RedisService;
}

describe('RateGate', () => {
  it('allows up to the limit, then refuses', async () => {
    const gate = new RateGate(fakeRedis(), queue);
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await gate.allow('k', 3, 60));
    expect(results).toEqual([true, true, true, false, false]);
  });

  it('counts each key on its own', async () => {
    const gate = new RateGate(fakeRedis(), queue);
    for (let i = 0; i < 3; i++) await gate.allow('a', 3, 60);
    expect(await gate.allow('a', 3, 60)).toBe(false);
    expect(await gate.allow('b', 3, 60)).toBe(true);
  });

  it('keeps limiting in memory when Redis is down (the limit never silently disappears)', async () => {
    const down = {
      client: { incr: () => Promise.reject(new Error('connection refused')) },
    } as unknown as RedisService;
    const gate = new RateGate(down, queue);
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await gate.allow('k', 3, 60));
    expect(results).toEqual([true, true, true, false]);
  });

  it('clear() forgets every counter', async () => {
    const gate = new RateGate(fakeRedis(), queue);
    for (let i = 0; i < 4; i++) await gate.allow('k', 3, 60);
    await gate.clear();
    expect(await gate.allow('k', 3, 60)).toBe(true);
  });
});
