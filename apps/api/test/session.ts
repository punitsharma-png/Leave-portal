import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service';
import { ACCESS_COOKIE } from '../src/auth/auth.types';
import { PrismaService } from '../src/prisma/prisma.service';
import { SETTINGS_BACKUP_DIR } from './settings-backup';
import { DEFAULT_SETTINGS, SETTING_KEYS } from '../src/settings/settings.defaults';
import { SettingsService } from '../src/settings/settings.service';

/**
 * Signs in through AuthService (the password is still checked) and returns the access cookie.
 * Tests use this instead of POST /api/auth/login, which is rate-limited to 5 per minute;
 * the login endpoint itself is covered in auth-rbac.e2e-spec.ts.
 */
export async function sessionCookie(
  app: INestApplication,
  email: string,
  password: string,
): Promise<string[]> {
  const { tokens } = await app.get(AuthService).login(email, password);
  return [`${ACCESS_COOKIE}=${tokens.accessToken}`];
}

/**
 * The suites run against the developer's real database, where someone may have changed a rule on
 * the Settings page (e.g. switched off past dates). Each suite therefore runs on the DEFAULT
 * settings and puts the previous values back afterwards, so tests neither depend on nor
 * overwrite what a person chose.
 *
 *   let restore: () => Promise<void>;
 *   beforeAll(async () => { ...; restore = await useDefaultSettings(app); });
 *   afterAll(async () => { await restore(); await app.close(); });
 *
 * Safety net: the previous values are first written to a backup file, and test/global-teardown.ts
 * restores any backup still there (a suite whose setup timed out or crashed never reaches its
 * afterAll). A backup is removed as soon as its suite has restored the settings itself.
 */

export async function useDefaultSettings(app: INestApplication): Promise<() => Promise<void>> {
  const prisma = app.get(PrismaService);
  const saved = await prisma.setting.findMany({ where: { key: { in: [...SETTING_KEYS] } } });
  const backup = join(SETTINGS_BACKUP_DIR, `${Date.now()}-${randomUUID()}.json`);
  mkdirSync(SETTINGS_BACKUP_DIR, { recursive: true });
  writeFileSync(backup, JSON.stringify(saved.map((s) => ({ key: s.key, value: s.value }))));
  const write = async (rows: { key: string; value: Prisma.InputJsonValue }[]) => {
    for (const row of rows) {
      await prisma.setting.upsert({
        where: { key: row.key },
        create: { key: row.key, value: row.value },
        update: { value: row.value },
      });
    }
    await app.get(SettingsService).reload();
  };
  await write(
    SETTING_KEYS.map((key) => ({ key, value: DEFAULT_SETTINGS[key] as Prisma.InputJsonValue })),
  );
  return async () => {
    await write(
      saved.map((s) => ({
        key: s.key,
        value: (s.value === null ? Prisma.JsonNull : s.value) as Prisma.InputJsonValue,
      })),
    );
    rmSync(backup, { force: true });
  };
}
