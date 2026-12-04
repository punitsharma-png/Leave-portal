import { parseDurationSeconds } from '../common/duration';
import { parseMailEnv } from './mail.config';

export type NodeEnv = 'development' | 'production' | 'test';
const NODE_ENVS: readonly NodeEnv[] = ['development', 'production', 'test'];

export interface AppEnv {
  NODE_ENV: NodeEnv;
  DATABASE_URL: string;
  PORT: number;
  WEB_ORIGIN: string;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  /** seconds */
  JWT_ACCESS_TTL: number;
  /** seconds */
  JWT_REFRESH_TTL: number;
  COOKIE_SECURE: boolean;
  /** shared secret for POST /api/cron/*; null = cron endpoints disabled */
  CRON_SECRET: string | null;
  /** redis://[user:password@]host:port[/db] or rediss:// for TLS */
  REDIS_URL: string;
  /** key prefix for every BullMQ queue (lets tests use their own namespace) */
  QUEUE_PREFIX: string;
  /** run the BullMQ processors in this process (false on the API when worker.main runs them) */
  RUN_WORKERS: boolean;
  /** Web Push (VAPID) key pair; both null = push notifications off */
  VAPID_PUBLIC_KEY: string | null;
  VAPID_PRIVATE_KEY: string | null;
  /** contact for the push services: a mailto: or https: URL */
  VAPID_SUBJECT: string;
}

function optionalString(raw: Record<string, unknown>, key: string): string | null {
  const value = raw[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function requireString(raw: Record<string, unknown>, key: string, fallback?: string): string {
  const value = optionalString(raw, key) ?? fallback;
  if (value === undefined) throw new Error(`Environment variable ${key} is required`);
  return value;
}

function bool(raw: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = optionalString(raw, key);
  if (value === null) return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${key} must be "true" or "false"`);
}

function redisUrl(raw: Record<string, unknown>): string {
  const value = requireString(raw, 'REDIS_URL', 'redis://localhost:6379');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('REDIS_URL must be a URL such as redis://localhost:6379');
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must start with redis:// or rediss://');
  }
  return value;
}

/** Both VAPID keys, or neither (push off). Half a pair is a mistake worth failing for. */
function vapid(raw: Record<string, unknown>): {
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
} {
  const publicKey = optionalString(raw, 'VAPID_PUBLIC_KEY');
  const privateKey = optionalString(raw, 'VAPID_PRIVATE_KEY');
  if ((publicKey === null) !== (privateKey === null)) {
    throw new Error('Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither (push off)');
  }
  const subject = requireString(raw, 'VAPID_SUBJECT', 'mailto:admin@example.com');
  if (!/^(mailto:|https:\/\/)/.test(subject)) {
    throw new Error('VAPID_SUBJECT must be a mailto: or https:// URL');
  }
  return { publicKey, privateKey, subject };
}

/** Used by ConfigModule: fails fast at startup with a clear message when config is wrong. */
export function validateEnv(raw: Record<string, unknown>): AppEnv {
  const accessSecret = requireString(raw, 'JWT_ACCESS_SECRET');
  const refreshSecret = requireString(raw, 'JWT_REFRESH_SECRET');
  if (accessSecret.length < 32 || refreshSecret.length < 32) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be at least 32 characters');
  }
  if (accessSecret === refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
  }
  const cronSecret = optionalString(raw, 'CRON_SECRET');
  if (cronSecret !== null && cronSecret.length < 24) {
    throw new Error(
      'CRON_SECRET must be at least 24 characters (or leave it empty to disable cron)',
    );
  }
  const port = Number(requireString(raw, 'PORT', '3000'));
  if (!Number.isInteger(port) || port <= 0) throw new Error('PORT must be a positive integer');

  const nodeEnv = requireString(raw, 'NODE_ENV', 'development');
  if (!(NODE_ENVS as string[]).includes(nodeEnv)) {
    throw new Error(`NODE_ENV must be one of ${NODE_ENVS.join(', ')}`);
  }
  const queuePrefix = requireString(raw, 'QUEUE_PREFIX', 'leave');
  if (!/^[a-z0-9-]+$/i.test(queuePrefix)) {
    throw new Error('QUEUE_PREFIX may contain only letters, digits and dashes');
  }

  // Mail settings live in mail.config.ts; checking them here makes a bad setup fail at startup.
  parseMailEnv(raw as Record<string, string | undefined>);
  const push = vapid(raw);

  return {
    NODE_ENV: nodeEnv as NodeEnv,
    DATABASE_URL: requireString(raw, 'DATABASE_URL'),
    PORT: port,
    WEB_ORIGIN: requireString(raw, 'WEB_ORIGIN', 'http://localhost:5173'),
    JWT_ACCESS_SECRET: accessSecret,
    JWT_REFRESH_SECRET: refreshSecret,
    JWT_ACCESS_TTL: parseDurationSeconds(requireString(raw, 'JWT_ACCESS_TTL', '15m')),
    JWT_REFRESH_TTL: parseDurationSeconds(requireString(raw, 'JWT_REFRESH_TTL', '7d')),
    COOKIE_SECURE: requireString(raw, 'COOKIE_SECURE', 'false') === 'true',
    CRON_SECRET: cronSecret,
    REDIS_URL: redisUrl(raw),
    QUEUE_PREFIX: queuePrefix,
    RUN_WORKERS: bool(raw, 'RUN_WORKERS', raw['VERCEL'] !== '1'),
    VAPID_PUBLIC_KEY: push.publicKey,
    VAPID_PRIVATE_KEY: push.privateKey,
    VAPID_SUBJECT: push.subject,
  };
}
