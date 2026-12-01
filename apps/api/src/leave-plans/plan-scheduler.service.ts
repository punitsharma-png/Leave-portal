import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QUEUE_ADD_TIMEOUT_MS, withTimeout } from '../common/async';
import { JOB_IDS, JOBS, QUEUES } from '../queue/queue.constants';

export interface PlanJobData {
  planId: string;
}

/**
 * The plan timers in BullMQ. They are only timers: LeavePlan.autoApproveAt is the source of
 * truth, and the sweeper (every 10 min) catches anything Redis lost. Adding and removing jobs is
 * best effort and never blocks or fails a user's action.
 */
@Injectable()
export class PlanScheduler {
  private readonly logger = new Logger(PlanScheduler.name);

  constructor(@InjectQueue(QUEUES.PLANS) private readonly queue: Queue<PlanJobData>) {}

  async schedule(
    planId: string,
    autoApproveAt: Date | null,
    remindAt: Date | null,
    now = new Date(),
  ): Promise<void> {
    if (!autoApproveAt) return;
    await this.add(
      JOBS.PLAN_AUTO_APPROVE,
      JOB_IDS.planAutoApprove(planId),
      planId,
      autoApproveAt,
      now,
    );
    if (remindAt && remindAt > now) {
      await this.add(
        JOBS.PLAN_AUTO_APPROVE_REMINDER,
        JOB_IDS.planReminder(planId),
        planId,
        remindAt,
        now,
      );
    }
  }

  private async add(
    name: string,
    jobId: string,
    planId: string,
    at: Date,
    now: Date,
  ): Promise<void> {
    try {
      await withTimeout(
        this.queue.add(
          name,
          { planId },
          { jobId, delay: Math.max(0, at.getTime() - now.getTime()) },
        ),
        QUEUE_ADD_TIMEOUT_MS,
      );
    } catch (error) {
      this.logger.warn(
        `Could not schedule ${name} for plan ${planId} (the sweeper will catch it): ${(error as Error).message}`,
      );
    }
  }

  /** On a manual decision or cancel. The handlers are idempotent if this fails. */
  async cancel(planId: string): Promise<void> {
    for (const jobId of [JOB_IDS.planAutoApprove(planId), JOB_IDS.planReminder(planId)]) {
      try {
        const job = await withTimeout(this.queue.getJob(jobId), QUEUE_ADD_TIMEOUT_MS);
        if (job && !(await job.isActive())) await job.remove();
      } catch (error) {
        this.logger.warn(`Could not remove job ${jobId}: ${(error as Error).message}`);
      }
    }
  }
}
