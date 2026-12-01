import { Prisma, PrismaClient } from '@prisma/client';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS_BACKUP_DIR } from './settings-backup';

/** A backup older than this belongs to a run long gone: never apply it over later changes. */
const MAX_BACKUP_AGE_MS = 30 * 60_000;

/**
 * Puts back the settings of any suite that never restored them itself (its setup timed out or the
 * run was killed). Newest backup first, so the OLDEST (the true original) is applied last.
 */
async function restoreAbandonedSettings(prisma: PrismaClient): Promise<void> {
  let files: string[];
  try {
    files = readdirSync(SETTINGS_BACKUP_DIR).sort().reverse();
  } catch {
    return;
  }
  for (const name of files) {
    const path = join(SETTINGS_BACKUP_DIR, name);
    const written = Number(name.split('-')[0]);
    if (Number.isFinite(written) && Date.now() - written <= MAX_BACKUP_AGE_MS) {
      const rows = JSON.parse(readFileSync(path, 'utf8')) as {
        key: string;
        value: Prisma.JsonValue;
      }[];
      for (const row of rows) {
        const value = (row.value === null ? Prisma.JsonNull : row.value) as Prisma.InputJsonValue;
        await prisma.setting.upsert({
          where: { key: row.key },
          create: { key: row.key, value },
          update: { value },
        });
      }
    }
    rmSync(path, { force: true });
  }
}

/**
 * The suites delete the requests and plans they create; this removes the notifications and email
 * log rows those left behind, so test runs do not fill the developer's bell or email log.
 * Only rows whose request / plan no longer exists are touched.
 */
export default async function globalTeardown(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await restoreAbandonedSettings(prisma);
    await prisma.$executeRaw`
      DELETE FROM "Notification" n
      WHERE (n."requestId" IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM "Request" r WHERE r.id = n."requestId"))
         OR (n."planId" IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM "LeavePlan" p WHERE p.id = n."planId"))`;
    await prisma.$executeRaw`
      DELETE FROM "EmailLog" e
      WHERE (e."requestId" IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM "Request" r WHERE r.id = e."requestId"))
         OR (e."planId" IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM "LeavePlan" p WHERE p.id = e."planId"))`;
  } finally {
    await prisma.$disconnect();
  }
}
