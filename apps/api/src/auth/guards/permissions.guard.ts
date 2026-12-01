import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '../../common/permissions';
import type { AuthenticatedRequest } from '../auth.types';
import { PERMISSIONS_ANY_KEY, PERMISSIONS_KEY } from '../decorators';

/**
 * Global guard, runs after JwtAuthGuard.
 *  - @RequirePermissions(a, b): the user needs ALL of them (method overrides class).
 *  - @RequireAnyPermission(a, b): the user needs AT LEAST ONE of them.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const all = this.reflector.getAllAndOverride<Permission[] | undefined>(
      PERMISSIONS_KEY,
      targets,
    );
    const any = this.reflector.getAllAndOverride<Permission[] | undefined>(
      PERMISSIONS_ANY_KEY,
      targets,
    );
    if ((!all || all.length === 0) && (!any || any.length === 0)) return true;

    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    const granted = new Set(user?.permissions ?? []);

    const missing = (all ?? []).filter((p) => !granted.has(p));
    if (missing.length > 0) {
      throw new ForbiddenException(`You do not have permission to do this (${missing.join(', ')})`);
    }
    if (any && any.length > 0 && !any.some((p) => granted.has(p))) {
      throw new ForbiddenException(
        `You do not have permission to do this (needs one of: ${any.join(', ')})`,
      );
    }
    return true;
  }
}
