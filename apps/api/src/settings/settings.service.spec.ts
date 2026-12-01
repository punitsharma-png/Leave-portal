import { BadRequestException } from '@nestjs/common';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_SETTINGS } from './settings.defaults';
import { SettingsService } from './settings.service';

interface Row {
  key: string;
  value: unknown;
}

const LEAVE_TYPES: Record<string, { isActive: boolean; hasBalance: boolean }> = {
  Casual: { isActive: true, hasBalance: true },
  Unpaid: { isActive: true, hasBalance: false },
  Old: { isActive: false, hasBalance: true },
};

function setup(rows: Row[], roleNames: string[] = ['ADMIN', 'HR', 'EMPLOYEE']) {
  const upsert = jest.fn().mockResolvedValue(undefined);
  const tx = { setting: { upsert } };
  const prisma = {
    setting: { findMany: jest.fn().mockResolvedValue(rows) },
    role: {
      findMany: jest.fn(({ where }: { where: { name: { in: string[] } } }) =>
        Promise.resolve(
          roleNames.filter((n) => where.name.in.includes(n)).map((name) => ({ name })),
        ),
      ),
    },
    leaveType: {
      findUnique: jest.fn(({ where }: { where: { name: string } }) =>
        Promise.resolve(LEAVE_TYPES[where.name] ?? null),
      ),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new SettingsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
  );
  return { service, upsert, audit };
}

describe('SettingsService', () => {
  it('serves defaults when the table is empty', async () => {
    const { service } = setup([]);
    await service.onModuleInit();
    expect(service.getAll()).toEqual(DEFAULT_SETTINGS);
  });

  it('uses stored values and falls back to the default for corrupt rows', async () => {
    const { service } = setup([
      { key: 'enforceLeaveBalance', value: false },
      { key: 'weekendDays', value: 'not-a-list' },
      { key: 'someRetiredKey', value: 1 },
    ]);
    await service.onModuleInit();
    expect(service.get('enforceLeaveBalance')).toBe(false);
    expect(service.get('weekendDays')).toEqual(DEFAULT_SETTINGS.weekendDays);
  });

  it('returns copies, so callers cannot mutate the cache', async () => {
    const { service } = setup([]);
    await service.onModuleInit();
    service.get('weekendDays').push(3);
    expect(service.get('weekendDays')).toEqual([0, 6]);
  });

  it('updates, persists, audit-logs and caches a valid value', async () => {
    const { service, upsert, audit } = setup([]);
    await service.onModuleInit();
    await service.update('wfhMonthlyLimit', 4, 'admin-1');
    expect(service.get('wfhMonthlyLimit')).toBe(4);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'setting.updated',
        entityId: 'wfhMonthlyLimit',
        actorId: 'admin-1',
      }),
      expect.anything(),
    );
  });

  it('rejects an invalid value without writing anything', async () => {
    const { service, upsert } = setup([]);
    await service.onModuleInit();
    await expect(service.update('weekendDays', [9], 'admin-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it('rejects approval routing that names a role that does not exist', async () => {
    const { service } = setup([]);
    await service.onModuleInit();
    await expect(
      service.update(
        'approvalRouting',
        { EMPLOYEE: ['MANAGER'], LINKED_HR: ['ADMIN'], LINKED_ADMIN: ['ADMIN'] },
        'a',
      ),
    ).rejects.toThrow('MANAGER');
  });

  it('keeps the carry-forward minimum at or below the maximum', async () => {
    const { service, upsert } = setup([]);
    await service.onModuleInit();
    await expect(service.update('carryForwardMinDays', 6, 'a')).rejects.toThrow(
      'cannot be more than the maximum (5)',
    );
    await expect(service.update('carryForwardMaxDays', 0, 'a')).resolves.toBe(0);
    await expect(service.update('carryForwardMinDays', 1, 'a')).rejects.toThrow(
      BadRequestException,
    );
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('only accepts an active leave type with a balance as the carry-forward target', async () => {
    const { service } = setup([]);
    await service.onModuleInit();
    await expect(service.update('carryForwardTargetLeaveType', 'Casual', 'a')).resolves.toBe(
      'Casual',
    );
    for (const name of ['Unpaid', 'Old', 'Missing']) {
      await expect(service.update('carryForwardTargetLeaveType', name, 'a')).rejects.toThrow(
        'must be an active leave type that has a balance',
      );
    }
  });

  it('resets every key to its default', async () => {
    const { service, upsert } = setup([{ key: 'allowPastDates', value: false }]);
    await service.onModuleInit();
    await service.resetToDefaults('admin-1');
    expect(service.getAll()).toEqual(DEFAULT_SETTINGS);
    expect(upsert).toHaveBeenCalledTimes(Object.keys(DEFAULT_SETTINGS).length);
  });

  it('renames a role inside approval routing', async () => {
    const { service } = setup([
      {
        key: 'approvalRouting',
        value: { EMPLOYEE: ['LEAD', 'HR'], LINKED_HR: ['ADMIN'], LINKED_ADMIN: ['ADMIN', 'LEAD'] },
      },
    ]);
    await service.onModuleInit();
    const tx = { setting: { upsert: jest.fn() } };
    await service.renameRoleInRouting(tx as never, 'LEAD', 'TEAM_LEAD', 'admin-1');
    expect(service.get('approvalRouting')).toEqual({
      EMPLOYEE: ['TEAM_LEAD', 'HR'],
      LINKED_HR: ['ADMIN'],
      LINKED_ADMIN: ['ADMIN', 'TEAM_LEAD'],
    });
  });
});
