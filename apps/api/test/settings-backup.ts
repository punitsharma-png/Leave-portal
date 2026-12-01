import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where the e2e suites back up the settings before running on the defaults (see session.ts). */
export const SETTINGS_BACKUP_DIR = join(tmpdir(), 'leave-portal-e2e-settings-backup');
