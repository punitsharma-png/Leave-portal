import { BadRequestException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService, type Db } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  type ApprovalRouting,
  DEFAULT_SETTINGS,
  SETTING_KEYS,
  type SettingKey,
  type SettingsShape,
} from './settings.defaults';
import { parseSetting, rolesInRouting } from './settings.validators';

export function isSettingKey(value: string): value is SettingKey {
  return (SETTING_KEYS as string[]).includes(value);
}

/**
 * Read-through cache of the Setting table. Every business rule reads its configuration here.
 * Values are validated when loaded; a missing or corrupt row falls back to the seeded default,
 * so the app keeps working. (Single-process cache: if the API is ever scaled horizontally,
 * swap this for a shared cache or a short TTL.)
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly logger = new Logger(SettingsService.name);
  private cache: SettingsShape = structuredClone(DEFAULT_SETTINGS);
  private readonly listeners: ((keys: SettingKey[]) => Promise<void>)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.reload();
  }

  async reload(): Promise<void> {
    const rows = await this.prisma.setting.findMany();
    const next: SettingsShape = structuredClone(DEFAULT_SETTINGS);
    for (const row of rows) {
      if (!isSettingKey(row.key)) continue;
      this.assign(next, row.key, row.value);
    }
    this.cache = next;
  }

  /**
   * Runs after a committed change (update or reset) with the keys that changed. Lets other
   * services react (e.g. recompute WFH-limit flags) without a module dependency cycle.
   */
  onChange(listener: (keys: SettingKey[]) => Promise<void>): void {
    this.listeners.push(listener);
  }

  private async notify(keys: SettingKey[]): Promise<void> {
    for (const listener of this.listeners) {
      try {
        await listener(keys);
      } catch (error) {
        this.logger.error(`Settings listener failed: ${(error as Error).message}`);
      }
    }
  }

  get<K extends SettingKey>(key: K): SettingsShape[K] {
    return structuredClone(this.cache[key]);
  }

  getAll(): SettingsShape {
    return structuredClone(this.cache);
  }

  async update<K extends SettingKey>(
    key: K,
    raw: unknown,
    actorId: string,
  ): Promise<SettingsShape[K]> {
    const parsed = parseSetting(key, raw);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const value = parsed.value;
    if (key === 'approvalRouting') await this.assertRolesExist(value as ApprovalRouting);
    if (key === 'carryForwardTargetLeaveType') await this.assertCarryTarget(value as string);
    this.assertCarryRange(key, value);

    const previous = this.cache[key];
    await this.prisma.$transaction(async (tx) => {
      await this.write(tx, key, value, actorId);
      await this.audit.log(
        {
          actorId,
          action: 'setting.updated',
          entityType: 'Setting',
          entityId: key,
          metadata: { from: toJson(previous), to: toJson(value) },
        },
        tx,
      );
    });
    this.setCached(key, value);
    await this.notify([key]);
    return structuredClone(value);
  }

  async resetToDefaults(actorId: string): Promise<SettingsShape> {
    const previous = this.getAll();
    await this.prisma.$transaction(async (tx) => {
      for (const key of SETTING_KEYS) await this.write(tx, key, DEFAULT_SETTINGS[key], actorId);
      await this.audit.log(
        {
          actorId,
          action: 'settings.reset',
          entityType: 'Setting',
          metadata: { from: toJson(previous) },
        },
        tx,
      );
    });
    this.cache = structuredClone(DEFAULT_SETTINGS);
    await this.notify([...SETTING_KEYS]);
    return this.getAll();
  }

  /** Keeps approval routing consistent when a role is renamed (call inside the rename transaction). */
  async renameRoleInRouting(
    tx: Db,
    oldName: string,
    newName: string,
    actorId: string,
  ): Promise<void> {
    const routing = this.get('approvalRouting');
    if (!rolesInRouting(routing).has(oldName)) return;
    const swap = (names: string[]): string[] => names.map((n) => (n === oldName ? newName : n));
    const next: ApprovalRouting = {
      EMPLOYEE: swap(routing.EMPLOYEE),
      LINKED_HR: swap(routing.LINKED_HR),
      LINKED_ADMIN: swap(routing.LINKED_ADMIN),
    };
    await this.write(tx, 'approvalRouting', next, actorId);
    this.setCached('approvalRouting', next);
  }

  /** Keeps the carry-forward target in step when its leave type is renamed (inside that tx). */
  async renameLeaveTypeTarget(
    tx: Db,
    oldName: string,
    newName: string,
    actorId: string,
  ): Promise<void> {
    if (this.cache.carryForwardTargetLeaveType !== oldName) return;
    await this.write(tx, 'carryForwardTargetLeaveType', newName, actorId);
    this.setCached('carryForwardTargetLeaveType', newName);
  }

  private setCached<K extends SettingKey>(key: K, value: SettingsShape[K]): void {
    const next = { ...this.cache };
    next[key] = value;
    this.cache = next;
  }

  private async assertRolesExist(routing: ApprovalRouting): Promise<void> {
    const names = [...rolesInRouting(routing)];
    const found = await this.prisma.role.findMany({
      where: { name: { in: names } },
      select: { name: true },
    });
    const known = new Set(found.map((r) => r.name));
    const unknown = names.filter((n) => !known.has(n));
    if (unknown.length > 0) {
      throw new BadRequestException(`Unknown role(s) in approval routing: ${unknown.join(', ')}`);
    }
  }

  /** carryForwardMinDays may never exceed carryForwardMaxDays (checked against the other stored key). */
  private assertCarryRange(key: SettingKey, value: unknown): void {
    const min = key === 'carryForwardMinDays' ? value : this.cache.carryForwardMinDays;
    const max = key === 'carryForwardMaxDays' ? value : this.cache.carryForwardMaxDays;
    if (typeof min === 'number' && typeof max === 'number' && min > max) {
      throw new BadRequestException(
        `Carry-forward minimum (${min}) cannot be more than the maximum (${max})`,
      );
    }
  }

  /** Carried days must land on an active leave type that has a balance. */
  private async assertCarryTarget(name: string): Promise<void> {
    const type = await this.prisma.leaveType.findUnique({
      where: { name },
      select: { isActive: true, hasBalance: true },
    });
    if (!type || !type.isActive || !type.hasBalance) {
      throw new BadRequestException(
        `Carry-forward target "${name}" must be an active leave type that has a balance`,
      );
    }
  }

  private async write<K extends SettingKey>(
    tx: Db,
    key: K,
    value: SettingsShape[K],
    actorId: string,
  ): Promise<void> {
    const json = toJson(value);
    await tx.setting.upsert({
      where: { key },
      create: { key, value: json, updatedBy: actorId },
      update: { value: json, updatedBy: actorId },
    });
  }

  private assign<K extends SettingKey>(target: SettingsShape, key: K, raw: unknown): void {
    const parsed = parseSetting(key, raw);
    if (parsed.ok) {
      target[key] = parsed.value;
    } else {
      this.logger.warn(`Setting "${key}" is invalid (${parsed.error}); using the default`);
    }
  }
}

/** Setting values are plain JSON (numbers, booleans, null, arrays, objects). */
function toJson(value: unknown): Prisma.InputJsonValue {
  return (value === null ? Prisma.JsonNull : value) as Prisma.InputJsonValue;
}
