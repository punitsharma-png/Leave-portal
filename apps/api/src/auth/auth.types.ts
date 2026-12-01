import type { Request } from 'express';
import type { Permission } from '../common/permissions';

/** The authenticated user attached to every protected request (loaded fresh from the DB). */
export interface AuthUser {
  id: string;
  empCode: string;
  name: string;
  email: string;
  department: string | null;
  designation: string | null;
  role: { id: number; name: string; isSystem: boolean };
  permissions: Permission[];
  /** the initial password must be changed before anything else (setting forcePasswordChangeOnFirstLogin) */
  mustChangePassword: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  /** when the access token used for this request expires */
  sessionExpiresAt?: Date | null;
}

export type TokenKind = 'access' | 'refresh';

export interface JwtPayload {
  sub: string;
  type: TokenKind;
  /** seconds since the epoch (set by the JWT library) */
  exp?: number;
  /**
   * The user's tokenVersion when the token was issued. A token whose version no longer matches
   * (the password was reset, sessions were revoked) is refused. Tokens issued before this existed
   * have none and count as version 0.
   */
  tv?: number;
}

export const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';
/**
 * Non-secret marker (value "1") on path "/" with the refresh token's lifetime. The web app's
 * middleware only checks that it exists to redirect signed-out visitors to /login; the JWT
 * cookies stay scoped to /api and every permission check stays in the API guards.
 */
export const SESSION_COOKIE = 'has_session';
