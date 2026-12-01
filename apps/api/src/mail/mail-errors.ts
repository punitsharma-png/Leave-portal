/**
 * How a send failure is handled:
 *  - retry: network errors, HTTP 429, 5xx and Google rate-limit errors (exponential backoff);
 *  - permanent: the message or a recipient is invalid (HTTP 400): retrying cannot help;
 *  - auth: delegation / credentials problems (HTTP 401/403, invalid_grant, unauthorized_client):
 *    permanent AND an Admin must fix the setup.
 */
export type FailureKind = 'retry' | 'permanent' | 'auth';

const RATE_LIMIT_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'dailyLimitExceeded',
  'quotaExceeded',
  'backendError',
]);
const AUTH_MESSAGES =
  /invalid_grant|unauthorized_client|invalid_client|delegation|not authorized|access_denied|precondition/i;
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'ECONNABORTED',
  'ESOCKETTIMEDOUT',
]);

interface ErrorLike {
  code?: unknown;
  status?: unknown;
  message?: unknown;
  response?: { status?: unknown; data?: unknown };
  errors?: unknown;
}

function reasons(e: ErrorLike): string[] {
  const list = Array.isArray(e.errors) ? e.errors : [];
  return list
    .map((x: unknown) =>
      typeof x === 'object' && x !== null && 'reason' in x
        ? String((x as { reason: unknown }).reason)
        : '',
    )
    .filter(Boolean);
}

export function httpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const e = error as ErrorLike;
  for (const candidate of [e.response?.status, e.status, e.code]) {
    if (typeof candidate === 'number' && candidate >= 100 && candidate < 600) return candidate;
    if (typeof candidate === 'string' && /^\d{3}$/.test(candidate)) return Number(candidate);
  }
  return null;
}

export function classifyFailure(error: unknown): FailureKind {
  if (typeof error !== 'object' || error === null) return 'retry';
  const e = error as ErrorLike;
  const message = typeof e.message === 'string' ? e.message : '';
  const data = e.response?.data;
  const dataText = typeof data === 'string' ? data : data ? JSON.stringify(data) : '';
  if (typeof e.code === 'string' && NETWORK_CODES.has(e.code)) return 'retry';
  if (AUTH_MESSAGES.test(message) || AUTH_MESSAGES.test(dataText)) return 'auth';

  const status = httpStatus(error);
  if (status === null) return 'retry'; // no HTTP answer: network trouble
  if (status === 429 || status >= 500) return 'retry';
  if (status === 403 && reasons(e).some((r) => RATE_LIMIT_REASONS.has(r))) return 'retry';
  if (status === 401 || status === 403) return 'auth';
  if (status >= 400) return 'permanent';
  return 'retry';
}

/**
 * A short, safe description for EmailLog.lastError and logs: never the private key, never a
 * message body, at most 500 characters.
 */
export function describeFailure(error: unknown): string {
  const status = httpStatus(error);
  const raw =
    typeof error === 'object' && error !== null && typeof (error as ErrorLike).message === 'string'
      ? ((error as ErrorLike).message as string)
      : String(error);
  const clean = raw
    .replace(/-----BEGIN[\s\S]*?-----END[^-]*-----/g, '[redacted key]')
    .replace(/[A-Za-z0-9+/_-]{120,}={0,2}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  return `${status ? `HTTP ${status}: ` : ''}${clean}`.slice(0, 500);
}
