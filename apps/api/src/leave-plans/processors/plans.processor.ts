import { Processor } from '@nestjs/bullmq';
import { Inject, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { DelayedError, type Job, type Queue, UnrecoverableError } from 'bullmq';
import { queueConfig } from '../../config/queue.config';
import { GatedWorkerHost } from '../../queue/gated-worker.host';
import { JOBS, QUEUES, SCHEDULES } from '../../queue/queue.constants';
import { upsertSchedule } from '../../queue/schedulers';
import { PlanDecisionsService } from '../plan-decisions.service';
import type { PlanJobData } from '../plan-scheduler.service';

/**
 * `plans` queue: the delayed auto-approval and reminder per plan, and the 10-minute sweeper.
 * Every handler is idempotent (a decided or cancelled plan is a no-op), so a duplicate or late
 * job is harmless.
 */
@Processor(QUEUES.PLANS, { autorun: false })
export class PlansProcessor extends GatedWorkerHost implements OnModuleInit {
  constructor(
    @Inject(queueConfig.KEY) queueSettings: ConfigType<typeof queueConfig>,
    @InjectQueue(QUEUES.PLANS) private readonly queue: Queue,
    private readonly plans: PlanDecisionsService,
  ) {
    super(queueSettings);
  }

  onModuleInit(): void {
    if (!this.runsWorkers) return;
    upsertSchedule(
      this.queue,
      JOBS.SWEEP_OVERDUE_PLANS,
      { every: SCHEDULES.SWEEP_OVERDUE_PLANS_MS },
      this.logger,
    );
  }

  async process(job: Job<PlanJobData>, token?: string): Promise<unknown> {
    switch (job.name) {
      case JOBS.PLAN_AUTO_APPROVE: {
        const outcome = await this.plans.autoApprove(job.data.planId);
        if (outcome.status === 'early' && token) {
          // Fired a little before the deadline (clock skew): wait for the exact moment.
          await job.moveToDelayed(outcome.at.getTime(), token);
          throw new DelayedError();
        }
        return outcome;
      }
      case JOBS.PLAN_AUTO_APPROVE_REMINDER:
        return { reminded: await this.plans.remind(job.data.planId) };
      case JOBS.SWEEP_OVERDUE_PLANS:
        return { handled: await this.plans.sweep() };
      default:
        throw new UnrecoverableError(`Unknown plans job "${job.name}"`);
    }
  }
}
