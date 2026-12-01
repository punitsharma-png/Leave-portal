/* Verifies that stored balances match the requests that produced them. Read-only.
 *   npm run db:check
 * Exit code 1 when anything is inconsistent. */
import { PrismaClient } from '@prisma/client';
import { toIsoDate } from '../src/common/dates';
import { storedDaysByYear } from '../src/requests/request-days';
import { SETTING_KEYS } from '../src/settings/settings.defaults';
import { parseSetting } from '../src/settings/settings.validators';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const problems: string[] = [];

  const [settings, holidays, requests, balances, leaveTypes] = await Promise.all([
    prisma.setting.findMany(),
    prisma.holiday.findMany(),
    prisma.request.findMany({ where: { type: 'LEAVE', status: { in: ['PENDING', 'APPROVED'] } } }),
    prisma.leaveBalance.findMany({ include: { adjustments: true } }),
    prisma.leaveType.findMany(),
  ]);
  const withBalance = new Set(leaveTypes.filter((t) => t.hasBalance).map((t) => t.id));

  // 1. Every setting is present and valid.
  for (const key of SETTING_KEYS) {
    const row = settings.find((s) => s.key === key);
    if (!row) problems.push(`setting ${key} is missing (default used)`);
    else if (!parseSetting(key, row.value).ok) problems.push(`setting ${key} is invalid`);
  }

  // 2. Balances: pending/used must equal the sum of the requests, split by year.
  //    Leave types without a balance (Unpaid) must have no balance rows at all.
  const weekendRow = settings.find((s) => s.key === 'weekendDays');
  const weekend = weekendRow && parseSetting('weekendDays', weekendRow.value);
  const rules = {
    weekendDays: weekend && weekend.ok ? weekend.value : [0, 6],
    holidays: new Set(holidays.map((h) => toIsoDate(h.date))),
  };
  const expected = new Map<string, { pending: number; used: number }>();
  for (const r of requests) {
    if (r.leaveTypeId === null) {
      problems.push(`leave request ${r.id} has no leave type`);
      continue;
    }
    if (!withBalance.has(r.leaveTypeId)) continue;
    const split = storedDaysByYear({ ...r, totalDays: Number(r.totalDays) }, rules);
    for (const [year, days] of split) {
      const key = `${r.userId}:${r.leaveTypeId}:${year}`;
      const e = expected.get(key) ?? { pending: 0, used: 0 };
      if (r.status === 'PENDING') e.pending += days;
      else e.used += days;
      expected.set(key, e);
    }
  }
  const seen = new Set<string>();
  for (const b of balances) {
    const key = `${b.userId}:${b.leaveTypeId}:${b.year}`;
    seen.add(key);
    if (!withBalance.has(b.leaveTypeId)) {
      problems.push(`balance ${key} exists for a leave type without a balance`);
      continue;
    }
    const e = expected.get(key) ?? { pending: 0, used: 0 };
    if (Number(b.pending) !== e.pending || Number(b.used) !== e.used) {
      problems.push(
        `balance ${key}: stored pending=${Number(b.pending)} used=${Number(b.used)}, expected pending=${e.pending} used=${e.used}`,
      );
    }
  }
  for (const key of expected.keys()) {
    if (!seen.has(key)) problems.push(`balance row missing for ${key}`);
  }

  // 3. Request sanity.
  const all = await prisma.request.findMany();
  for (const r of all) {
    if (r.endDate < r.startDate) problems.push(`request ${r.id} ends before it starts`);
    if (r.isHalfDay && r.startDate.getTime() !== r.endDate.getTime())
      problems.push(`half-day request ${r.id} spans several dates`);
    if (r.isHalfDay !== (r.halfDaySession !== null))
      problems.push(`request ${r.id} half-day flag/session mismatch`);
    if ((r.type === 'WFH') !== (r.leaveTypeId === null))
      problems.push(`request ${r.id} type/leaveType mismatch`);
    if (r.exceedsWfhLimit && r.type !== 'WFH')
      problems.push(`request ${r.id} is flagged over the WFH limit but is not WFH`);
  }

  // 4. Linked accounts: one hop only (a linked employee account never links onward).
  const linked = await prisma.user.findMany({
    where: { linkedUserId: { not: null } },
    select: { id: true, email: true, linkedUser: { select: { linkedUserId: true } } },
  });
  for (const u of linked) {
    if (u.linkedUser?.linkedUserId)
      problems.push(`${u.email} links to an account that links onward`);
  }

  // 5. Leftovers from automated tests.
  const leftovers = await prisma.holiday.count({ where: { name: { startsWith: 'E2E' } } });
  const testRoles = await prisma.role.count({ where: { name: { startsWith: 'E2E_' } } });
  if (leftovers + testRoles > 0)
    problems.push(`test leftovers: ${leftovers} holidays, ${testRoles} roles`);

  console.log(
    `Checked ${SETTING_KEYS.length} settings, ${balances.length} balances, ${all.length} requests, ${holidays.length} holidays.`,
  );
  if (problems.length === 0) {
    console.log('OK: data is consistent.');
  } else {
    console.log(`${problems.length} problem(s):`);
    problems.forEach((p) => console.log(`  - ${p}`));
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
