// Runs the whole suite under several machine time zones: what the screen shows must not change.
import { spawnSync } from 'node:child_process';

const ZONES = ['America/New_York', 'Asia/Tokyo'];
let failed = false;
for (const TZ of ZONES) {
  console.log(`\n=== vitest with TZ=${TZ} ===`);
  const run = spawnSync('npx', ['vitest', 'run'], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, TZ },
  });
  if (run.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
