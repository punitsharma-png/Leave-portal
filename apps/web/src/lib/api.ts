import axios, { AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios';
import { syncServerClockFromHeader } from './time';
import type { ApiErrorBody } from './types';

/**
 * All calls go to same-origin /api (Next.js rewrites it to the NestJS API), so the httpOnly auth
 * cookies are sent automatically. Tokens are never visible to JavaScript.
 */
export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
    // Override default application/json so dispatchRequest won't fall back to form-urlencoded;
    // Axios's xhr/fetch adapter then clears it so the browser adds the multipart boundary.
    if (typeof config.headers.setContentType === 'function') {
      config.headers.setContentType('multipart/form-data');
    } else {
      config.headers['Content-Type'] = 'multipart/form-data';
    }
  }
  return config;
});

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

let refreshing: Promise<void> | null = null;
let onSessionExpired: (() => void) | null = null;

/** Called once when the session cannot be refreshed (the auth provider redirects to login). */
export function setSessionExpiredHandler(handler: () => void): void {
  onSessionExpired = handler;
}

const NO_REFRESH = ['/auth/login', '/auth/refresh', '/auth/logout'];

api.interceptors.response.use(
  (response) => {
    // Every answer carries the server's time: keeps the on-screen clock honest (see lib/time.ts).
    syncServerClockFromHeader(response.headers?.date);
    return response;
  },
  async (error: AxiosError<ApiErrorBody>) => {
    const config = error.config as RetriableConfig | undefined;
    const url = config?.url ?? '';
    if (
      error.response?.status !== 401 ||
      !config ||
      config._retried ||
      NO_REFRESH.some((path) => url.endsWith(path))
    ) {
      throw error;
    }
    config._retried = true;
    try {
      // One refresh at a time, shared by every request that failed with 401.
      refreshing ??= api.post('/auth/refresh').then(() => undefined);
      await refreshing;
    } catch (refreshError) {
      onSessionExpired?.();
      throw refreshError;
    } finally {
      refreshing = null;
    }
    return api(config as AxiosRequestConfig);
  },
);

/** The user-facing message of any error thrown by an API call. */
export function errorMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (axios.isAxiosError<ApiErrorBody>(error)) {
    if (!error.response) return 'Cannot reach the server. Check your connection.';
    if (error.response.status === 429)
      return 'Too many attempts. Please wait a minute and try again.';
    return error.response.data?.message ?? fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Field-level / row-level messages, when the API returned them. */
export function errorDetails(error: unknown): string[] {
  if (axios.isAxiosError<ApiErrorBody>(error)) return error.response?.data?.details ?? [];
  return [];
}

export function errorStatus(error: unknown): number | null {
  return axios.isAxiosError(error) ? (error.response?.status ?? null) : null;
}
