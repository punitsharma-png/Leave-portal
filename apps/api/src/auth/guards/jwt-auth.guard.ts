import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../auth.service';
import { ACCESS_COOKIE, type AuthenticatedRequest } from '../auth.types';
import { IS_PUBLIC_KEY } from '../decorators';

/**
 * Global guard. Reads the access token from the httpOnly cookie (or a Bearer header, handy for
 * Swagger and tests) and loads the user with their role on every request, so deactivation and
 * role/permission changes take effect immediately.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractAccessToken(req);
    if (!token) throw new UnauthorizedException('Not authenticated');

    const { userId, tokenVersion, expiresAt } = await this.auth.verifySession(token);
    req.user = await this.auth.loadActiveUser(userId, tokenVersion);
    req.sessionExpiresAt = expiresAt;
    return true;
  }
}

function extractAccessToken(req: AuthenticatedRequest): string | null {
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  const fromCookie = cookies?.[ACCESS_COOKIE];
  if (fromCookie) return fromCookie;
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length).trim() || null;
  return null;
}
