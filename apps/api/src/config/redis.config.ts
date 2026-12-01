import { registerAs } from '@nestjs/config';
import type { RedisOptions } from 'ioredis';
import { validateEnv } from './env.validation';

export interface RedisConfig {
  url: string;
  /** ioredis options parsed from REDIS_URL (BullMQ and pub/sub use the same server) */
  options: RedisOptions;
}

/** redis://user:pass@host:6380/2 -> ioredis options. rediss:// turns TLS on. */
export function redisOptionsFromUrl(value: string): RedisOptions {
  const url = new URL(value);
  const db = url.pathname.replace(/^\//, '');
  return {
    host: url.hostname || 'localhost',
    port: url.port ? Number(url.port) : 6379,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(db ? { db: Number(db) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

export const redisConfig = registerAs('redis', (): RedisConfig => {
  const env = validateEnv(process.env);
  return { url: env.REDIS_URL, options: redisOptionsFromUrl(env.REDIS_URL) };
});
