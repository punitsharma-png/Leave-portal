import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, type Request } from '@prisma/client';
import { AuditService, type Db } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { BalanceLedgerService } from '../balances/balance-ledger.service';
import { parseIsoDate, todayInTimezone } from '../common/dates';
import { HolidayCalendarService } from '../holidays/holiday-calendar.service';
import { DomainEventsService } from '../events/domain-events.service';
import { RequestCancelledEvent, RequestSubmittedEvent } from '../events/request.event';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import type {
  CancelRequestDto,
  PreviewRequestDto,
  RequestDraftDto,
  UpdateRequestDto,
} from './dto/request.dto';
import { storedDaysByYear } from './request-days';
import {
  type BalanceSnapshot,
  blockingErrors,
  type Evaluation,
  type EvaluationContext,
  evaluateRequest,
  type Issue,
  MAX_RANGE_DAYS,
  monthWindow,
  type RequestDraft,
} from './request-rules';
import { assertNotPlanSegment } from './plan-segment.guard';
import { REQUEST_INCLUDE, type RequestView, toRequestView } from './request-view';
import { RequestDecisionsService } from './request-decisions.service';
import type { WfhMonthUsage } from './wfh-limit';
import { monthsTouched, WfhLimitService } from './wfh-limit.service';

export interface PreviewResponse {
  totalDays: number;
  byYear: { year: number; days: number }[];
  isPast: boolean;
  leaveType: { id: number; name: string; hasBalance: boolean; isPaid: boolean } | null;
  balance: {
    year: number;
    allocated: number;
    remaining: number;
    requested: number;
    after: number;
  }[];
  overBalance: boolean;
  /** WFH: usage per month vs wfhMonthlyLimit (empty for leave or when the check is off) */
  wfhLimit: WfhMonthUsage[];
  exceedsWfhLimit: boolean;
  issues: Issue[];
  /** no blocking errors */
  canSubmit: boolean;
  /** blocked only by rules this user may override with a reason */
  canOverride: boolean;
}

export interface SubmitResponse {
  request: RequestView;
  /** warnings / info that applied (e.g. over balance, WFH limit, past date) */
  issues: Issue[];
}

export interface MyRequestView extends RequestView {
  canEdit: boolean;
  canCancel: boolean;
}

const DAY_MS = 86_400_000;

@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly calendar: HolidayCalendarService,
    private readonly ledger: BalanceLedgerService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly decisions: RequestDecisionsService,
    private readonly wfhLimit: WfhLimitService,
  ) {}

  // ---------------------------------------------------------------- queries

  async mine(user: AuthUser): Promise<MyRequestView[]> {
    const rows = await this.prisma.request.findMany({
      // Plan segments are listed with their plan (My plans), never one by one.
      where: { userId: user.id, planId: null },
      include: REQUEST_INCLUDE,
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    });
    const names = await this.onBehalfNames(rows);
    const allowEdit = this.settings.get('allowEditPendingRequest');
    return rows.map((r) => ({
      ...toRequestView(r, names),
      canEdit: r.status === 'PENDING' && allowEdit,
      canCancel: r.status === 'PENDING',
    }));
  }

  async view(id: string, db: Db = this.prisma): Promise<RequestView> {
    const r = await db.request.findUnique({ where: { id }, include: REQUEST_INCLUDE });
    if (!r) throw new NotFoundException('Request not found');
    return toRequestView(r, await this.onBehalfNames([r], db));
  }

  async preview(actor: AuthUser, dto: PreviewRequestDto): Promise<PreviewResponse> {
    const targetId = actor.id;

    let excluded: Request | null = null;
    if (dto.requestId) {
      excluded = await this.prisma.request.findUnique({ where: { id: dto.requestId } });
      if (!excluded || excluded.userId !== targetId)
        throw new NotFoundException('Request not found');
    }
    const draft = this.toDraft(dto);
    const ctx = await this.loadContext(this.prisma, targetId, draft, excluded);
    const ev = evaluateRequest(draft, ctx);
    const errors = blockingErrors(ev.issues);
    return {
      totalDays: ev.totalDays,
      byYear: [...ev.byYear.entries()]
        .sort(([a], [b]) => a - b)
        .map(([year, days]) => ({ year, days })),
      isPast: ev.isPast,
      leaveType: ctx.leaveType
        ? {
            id: ctx.leaveType.id,
            name: ctx.leaveType.name,
            hasBalance: ctx.leaveType.hasBalance,
            isPaid: ctx.leaveType.isPaid,
          }
        : null,
      balance: ev.balance,
      overBalance: ev.overBalance,
      wfhLimit: ev.wfhLimit,
      exceedsWfhLimit: ev.exceedsWfhLimit,
      issues: ev.issues,
      canSubmit: errors.length === 0,
      canOverride:
        errors.length > 0 && errors.every((e) => e.overridable) && this.canOverride(actor),
    };
  }

  // -------------------------------------------------------------- mutations

  /** Employees apply for themselves only (there is no "apply on behalf"). */
  submitOwn(actor: AuthUser, dto: RequestDraftDto): Promise<SubmitResponse> {
    return this.submit(actor, dto);
  }

  async update(actor: AuthUser, id: string, dto: UpdateRequestDto): Promise<SubmitResponse> {
    const existing = await this.prisma.request.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Request not found');
    if (existing.userId !== actor.id)
      throw new ForbiddenException('You can only edit your own requests');
    assertNotPlanSegment(existing);
    if (!this.settings.get('allowEditPendingRequest')) {
      throw new ForbiddenException(
        'Editing pending requests is turned off. Cancel it and apply again.',
      );
    }
    this.assertOverrideAllowed(actor, dto.overrideReason);

    const type = dto.type ?? existing.type;
    const isHalfDay = dto.isHalfDay ?? existing.isHalfDay;
    const merged: RequestDraftDto = {
      type,
      leaveTypeId:
        dto.leaveTypeId !== undefined
          ? dto.leaveTypeId
          : type === 'WFH'
            ? null
            : existing.leaveTypeId,
      startDate: dto.startDate ?? toIso(existing.startDate),
      endDate: dto.endDate ?? toIso(existing.endDate),
      isHalfDay,
      halfDaySession: isHalfDay
        ? dto.halfDaySession !== undefined
          ? dto.halfDaySession
          : existing.halfDaySession
        : null,
      reason: dto.reason !== undefined ? dto.reason : existing.reason,
    };
    const draft = this.toDraft(merged);

    const { requestId, issues } = await this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, existing.userId);
      const current = await this.lockRequest(tx, id);
      if (current.status !== 'PENDING') {
        throw new ConflictException(
          `This request is already ${current.status.toLowerCase()} and cannot be edited`,
        );
      }
      const ctx = await this.loadContext(tx, current.userId, draft, current);
      const ev = evaluateRequest(draft, ctx);
      const overridden = this.enforce(ev.issues, dto.overrideReason, actor);

      await this.releasePending(tx, current);
      if (draft.type === 'LEAVE' && draft.leaveTypeId !== null) {
        await this.ledger.apply(tx, {
          userId: current.userId,
          leaveTypeId: draft.leaveTypeId,
          byYear: ev.byYear,
          field: 'pending',
          sign: 1,
        });
      }
      const updated = await tx.request.update({
        where: { id },
        data: {
          type: draft.type,
          leaveTypeId: draft.leaveTypeId,
          startDate: draft.startDate,
          endDate: draft.endDate,
          isHalfDay: draft.isHalfDay,
          halfDaySession: draft.halfDaySession,
          totalDays: ev.totalDays,
          reason: merged.reason ?? null,
          overBalance: ev.overBalance,
          exceedsWfhLimit: ev.exceedsWfhLimit,
        },
      });
      // Recheck later WFH in the old and new months (this one may have moved or changed type).
      await this.wfhLimit.recompute(tx, current.userId, monthsTouched(current, updated));
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'request.updated',
          entityType: 'Request',
          entityId: id,
          metadata: { from: snapshot(current), to: snapshot(updated) },
        },
        tx,
      );
      await this.logOverride(tx, actor.id, id, overridden, dto.overrideReason);
      return { requestId: id, issues: ev.issues };
    });
    return { request: await this.view(requestId), issues: nonBlocking(issues) };
  }

  async cancel(actor: AuthUser, id: string, dto: CancelRequestDto): Promise<RequestView> {
    const existing = await this.prisma.request.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Request not found');
    assertNotPlanSegment(existing);
    if (existing.status === 'APPROVED') {
      // Rule 7: approvers (per approval routing) may cancel approved requests; this refunds the
      // balance. The routing check happens inside reverse(); employees get a 403 there.
      if (!actor.permissions.includes('approvals.manage')) {
        throw new ForbiddenException(
          'Approved requests can only be cancelled by an approver. Contact HR.',
        );
      }
      if (!dto.comment) {
        throw new BadRequestException('A comment is required to cancel an approved request');
      }
      return this.decisions.reverse(actor, id, dto.comment);
    }
    if (existing.status !== 'PENDING') {
      throw new ConflictException(`This request is already ${existing.status.toLowerCase()}`);
    }
    if (existing.userId !== actor.id) {
      throw new ForbiddenException('You can only cancel your own requests');
    }

    const event = new RequestCancelledEvent(id, existing.userId, actor.id);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockRequest(tx, id);
      if (current.status !== 'PENDING') {
        throw new ConflictException(`This request is already ${current.status.toLowerCase()}`);
      }
      await tx.request.update({ where: { id }, data: { status: 'CANCELLED' } });
      await this.releasePending(tx, current);
      if (current.type === 'WFH') {
        await this.wfhLimit.recompute(tx, current.userId, monthsTouched(current));
      }
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'request.cancelled',
          entityType: 'Request',
          entityId: id,
          metadata: { previousStatus: 'PENDING', comment: dto.comment ?? null },
        },
        tx,
      );
      await this.events.recordInTx(tx, event);
    });
    this.events.publish(event);
    return this.view(id);
  }

  // ------------------------------------------- building blocks (planned leave reuses them)

  /**
   * Creates one PENDING request from an evaluated draft and holds its leave days as pending.
   * Call inside a transaction that already holds `lockUser` for this employee.
   */
  async createInTx(
    tx: Db,
    input: {
      userId: string;
      draft: RequestDraft;
      evaluation: Evaluation;
      reason: string | null;
      planId?: string | null;
      /** submission time (plan segments get increasing times, so the WFH order is stable) */
      createdAt?: Date;
    },
  ): Promise<Request> {
    const { draft, evaluation: ev } = input;
    const created = await tx.request.create({
      data: {
        userId: input.userId,
        type: draft.type,
        leaveTypeId: draft.leaveTypeId,
        startDate: draft.startDate,
        endDate: draft.endDate,
        isHalfDay: draft.isHalfDay,
        halfDaySession: draft.halfDaySession,
        totalDays: ev.totalDays,
        reason: input.reason,
        overBalance: ev.overBalance,
        exceedsWfhLimit: ev.exceedsWfhLimit,
        planId: input.planId ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      },
    });
    if (draft.type === 'LEAVE' && draft.leaveTypeId !== null) {
      await this.ledger.apply(tx, {
        userId: input.userId,
        leaveTypeId: draft.leaveTypeId,
        byYear: ev.byYear,
        field: 'pending',
        sign: 1,
      });
    }
    return created;
  }

  /** Releases a PENDING request's held leave days (cancel / reject paths). */
  releasePendingInTx(tx: Db, request: Request): Promise<void> {
    return this.releasePending(tx, request);
  }

  /**
   * The evaluation context for a draft (holidays, leave type, balances, the employee's other
   * active requests). `excludeIds` leaves requests out of "others" (a plan re-checking itself).
   */
  contextFor(
    db: Db,
    userId: string,
    draft: RequestDraft,
    options: { excludeIds?: readonly string[] } = {},
  ): Promise<EvaluationContext> {
    return this.loadContext(db, userId, draft, null, options.excludeIds ?? []);
  }

  /** Throws 422 when blocking errors remain (employees cannot override). */
  enforceRules(issues: Issue[], actor: AuthUser): void {
    this.enforce(issues, undefined, actor);
  }

  /** Serialises every request change for one employee (call first in the transaction). */
  lockEmployee(tx: Db, userId: string): Promise<void> {
    return this.lockUser(tx, userId);
  }

  // --------------------------------------------------------------- internals

  private async submit(actor: AuthUser, dto: RequestDraftDto): Promise<SubmitResponse> {
    this.assertOverrideAllowed(actor, dto.overrideReason);
    const targetId = actor.id;
    const draft = this.toDraft(dto);

    const { requestId, issues } = await this.prisma.$transaction(async (tx) => {
      // Serialises all request changes for this employee: no double-booking under concurrency.
      await this.lockUser(tx, targetId);
      const ctx = await this.loadContext(tx, targetId, draft, null);
      const ev = evaluateRequest(draft, ctx);
      const overridden = this.enforce(ev.issues, dto.overrideReason, actor);

      const created = await this.createInTx(tx, {
        userId: targetId,
        draft,
        evaluation: ev,
        reason: dto.reason ?? null,
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'request.submitted',
          entityType: 'Request',
          entityId: created.id,
          metadata: snapshot(created),
        },
        tx,
      );
      await this.logOverride(tx, actor.id, created.id, overridden, dto.overrideReason);
      await this.events.recordInTx(tx, new RequestSubmittedEvent(created.id, targetId, actor.id));
      return { requestId: created.id, issues: ev.issues };
    });

    this.events.publish(new RequestSubmittedEvent(requestId, targetId, actor.id));
    return { request: await this.view(requestId), issues: nonBlocking(issues) };
  }

  /** Throws when blocking errors remain; returns the errors that were overridden. */
  private enforce(issues: Issue[], overrideReason: string | undefined, actor: AuthUser): Issue[] {
    const errors = blockingErrors(issues);
    if (errors.length === 0) return [];
    const hard = errors.filter((e) => !e.overridable);
    const canOverride =
      this.canOverride(actor) && overrideReason !== undefined && hard.length === 0;
    if (canOverride) return errors;

    const blocking = hard.length > 0 ? hard : errors;
    const hint =
      hard.length === 0 && this.canOverride(actor)
        ? ' Add an override reason to submit anyway.'
        : '';
    throw new UnprocessableEntityException({
      message: `${blocking[0]?.message ?? 'This request cannot be submitted'}${hint}`,
      details: blocking.map((e) => e.message),
    });
  }

  private async logOverride(
    tx: Db,
    actorId: string,
    requestId: string,
    overridden: Issue[],
    reason: string | undefined,
  ): Promise<void> {
    if (overridden.length === 0) return;
    await this.audit.log(
      {
        actorId,
        action: 'request.override',
        entityType: 'Request',
        entityId: requestId,
        metadata: {
          reason: reason ?? null,
          rules: overridden.map((i) => i.code),
          messages: overridden.map((i) => i.message),
        },
      },
      tx,
    );
  }

  private async releasePending(tx: Db, request: Request): Promise<void> {
    if (request.status !== 'PENDING' || request.type !== 'LEAVE' || request.leaveTypeId === null)
      return;
    const rules = await this.calendar.rulesFor(request.startDate, request.endDate, tx);
    await this.ledger.apply(tx, {
      userId: request.userId,
      leaveTypeId: request.leaveTypeId,
      byYear: storedDaysByYear({ ...request, totalDays: Number(request.totalDays) }, rules),
      field: 'pending',
      sign: -1,
    });
  }

  private async loadContext(
    db: Db,
    userId: string,
    draft: RequestDraft,
    excluded: Request | null,
    excludeIds: readonly string[] = [],
  ): Promise<EvaluationContext> {
    const start =
      draft.startDate.getTime() <= draft.endDate.getTime() ? draft.startDate : draft.endDate;
    const end =
      draft.startDate.getTime() <= draft.endDate.getTime() ? draft.endDate : draft.startDate;
    const tooLong = (end.getTime() - start.getTime()) / DAY_MS + 1 > MAX_RANGE_DAYS;
    const { from, to } = monthWindow(start, tooLong ? start : end);

    const [rules, leaveType, others] = await Promise.all([
      this.calendar.rulesFor(from, to, db),
      draft.leaveTypeId !== null
        ? db.leaveType.findUnique({ where: { id: draft.leaveTypeId } })
        : Promise.resolve(null),
      db.request.findMany({
        where: {
          userId,
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: to },
          endDate: { gte: from },
          ...(excluded || excludeIds.length > 0
            ? { id: { notIn: [...(excluded ? [excluded.id] : []), ...excludeIds] } }
            : {}),
        },
        select: {
          id: true,
          type: true,
          status: true,
          createdAt: true,
          startDate: true,
          endDate: true,
          isHalfDay: true,
          halfDaySession: true,
        },
      }),
    ]);

    const balances = new Map<number, BalanceSnapshot>();
    if (leaveType) {
      const years = [...new Set([start.getUTCFullYear(), end.getUTCFullYear()])];
      const rows = await db.leaveBalance.findMany({
        where: { userId, leaveTypeId: leaveType.id, year: { in: years } },
      });
      for (const b of rows) {
        balances.set(b.year, {
          allocated: Number(b.allocated),
          carriedForward: Number(b.carriedForward),
          used: Number(b.used),
          pending: Number(b.pending),
        });
      }
      // When editing, this request's own pending days must not count against it.
      if (
        excluded?.status === 'PENDING' &&
        excluded.type === 'LEAVE' &&
        excluded.leaveTypeId === leaveType.id
      ) {
        const ownRules = await this.calendar.rulesFor(excluded.startDate, excluded.endDate, db);
        const own = storedDaysByYear(
          { ...excluded, totalDays: Number(excluded.totalDays) },
          ownRules,
        );
        for (const [year, days] of own) {
          const snap = balances.get(year);
          if (snap) balances.set(year, { ...snap, pending: snap.pending - days });
        }
      }
    }

    return {
      today: todayInTimezone(this.settings.get('companyTimezone')),
      settings: {
        allowPastDates: this.settings.get('allowPastDates'),
        enforceLeaveBalance: this.settings.get('enforceLeaveBalance'),
        maxNegativeBalance: this.settings.get('maxNegativeBalance'),
        wfhMonthlyLimit: this.settings.get('wfhMonthlyLimit'),
        wfhLimitMode: this.settings.get('wfhLimitMode'),
        allowHalfDay: this.settings.get('allowHalfDay'),
      },
      rules,
      leaveType: leaveType
        ? {
            id: leaveType.id,
            name: leaveType.name,
            isActive: leaveType.isActive,
            defaultDays: Number(leaveType.defaultDays),
            hasBalance: leaveType.hasBalance,
            isPaid: leaveType.isPaid,
          }
        : null,
      balances,
      others: others.map((o) => ({
        ...o,
        status: o.status === 'APPROVED' ? 'APPROVED' : 'PENDING',
      })),
      draftCreatedAt: excluded?.createdAt ?? null,
    };
  }

  private toDraft(dto: RequestDraftDto): RequestDraft {
    const parse = (value: string, field: string): Date => {
      try {
        return parseIsoDate(value);
      } catch {
        throw new BadRequestException(`${field} "${value}" is not a valid date`);
      }
    };
    const isHalfDay = dto.isHalfDay ?? false;
    return {
      type: dto.type,
      leaveTypeId: dto.leaveTypeId ?? null,
      startDate: parse(dto.startDate, 'startDate'),
      endDate: parse(dto.endDate, 'endDate'),
      isHalfDay,
      halfDaySession: isHalfDay ? (dto.halfDaySession ?? null) : null,
    };
  }

  private canOverride(actor: AuthUser): boolean {
    return actor.permissions.includes('approvals.manage');
  }

  private assertOverrideAllowed(actor: AuthUser, overrideReason: string | undefined): void {
    if (overrideReason !== undefined && !this.canOverride(actor)) {
      throw new ForbiddenException('Only HR/Admin can override request rules');
    }
  }

  private async lockUser(tx: Db, userId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`);
  }

  private async lockRequest(tx: Db, id: string): Promise<Request> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Request" WHERE id = ${id} FOR UPDATE`);
    const request = await tx.request.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Request not found');
    return request;
  }

  private async onBehalfNames(
    rows: { onBehalfById: string | null }[],
    db: Db = this.prisma,
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(rows.map((r) => r.onBehalfById).filter((id): id is string => id !== null)),
    ];
    if (ids.length === 0) return new Map();
    const users = await db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
  }
}

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function nonBlocking(issues: Issue[]): Issue[] {
  return issues.filter((i) => i.severity !== 'error');
}

function snapshot(r: Request): Prisma.InputJsonObject {
  return {
    type: r.type,
    leaveTypeId: r.leaveTypeId,
    startDate: toIso(r.startDate),
    endDate: toIso(r.endDate),
    isHalfDay: r.isHalfDay,
    halfDaySession: r.halfDaySession,
    totalDays: Number(r.totalDays),
    reason: r.reason,
    overBalance: r.overBalance,
  };
}
