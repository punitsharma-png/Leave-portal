import { timingSafeEqual } from 'node:crypto';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

/**
 * Verifies the shared `CRON_SECRET` sent either in `x-cron-secret` (manual/external cron) or
 * `Authorization: Bearer <secret>` (Vercel Cron Jobs).
 */
export function verifyCronSecret(
  expected: string | null,
  headers: { secret?: string; authorization?: string },
): void {
  if (!expected) throw new ServiceUnavailableException('The cron endpoint is not configured');
  const bearer = headers.authorization?.startsWith('Bearer ')
    ? headers.authorization.slice('Bearer '.length).trim()
    : undefined;
  const given = Buffer.from(headers.secret ?? bearer ?? '');
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    throw new UnauthorizedException('Invalid cron secret');
  }
}
