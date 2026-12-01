import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Inject, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';
import { mailConfig } from '../../config/mail.config';
import { queueConfig } from '../../config/queue.config';
import { GatedWorkerHost } from '../../queue/gated-worker.host';
import { EMAIL_QUEUE_DEFAULTS, JOBS, QUEUES } from '../../queue/queue.constants';
import { type EmailJobData, MailService } from '../mail.service';

/**
 * Sends queued emails: 5 at a time, inside the EMAIL_RATE_MAX / EMAIL_RATE_WINDOW_MS limit.
 * Retries network errors, 429, 5xx and Google rate limits with exponential backoff (5 attempts,
 * first retry after 30 s); permanent failures (invalid message / recipient, auth or delegation
 * problems) fail at once (UnrecoverableError). Safe to run twice: a SENT email is skipped.
 */
@Processor(QUEUES.EMAIL, { autorun: false, concurrency: EMAIL_QUEUE_DEFAULTS.concurrency })
export class EmailProcessor extends GatedWorkerHost implements OnModuleInit {
  constructor(
    @Inject(queueConfig.KEY) queueSettings: ConfigType<typeof queueConfig>,
    @Inject(mailConfig.KEY) private readonly config: ConfigType<typeof mailConfig>,
    @InjectQueue(QUEUES.EMAIL) private readonly queue: Queue<EmailJobData>,
    private readonly mail: MailService,
  ) {
    super(queueSettings);
  }

  onModuleInit(): void {
    const limit = this.config.rateLimit;
    if (!this.runsWorkers || !limit) return;
    // A queue-wide limit: holds across every worker process, not just this one.
    this.queue.setGlobalRateLimit(limit.max, limit.windowMs).then(
      () => this.logger.log(`Email rate limit: ${limit.max} per ${limit.windowMs} ms`),
      (error: unknown) =>
        this.logger.warn(`Could not set the email rate limit: ${(error as Error).message}`),
    );
  }

  async process(job: Job<EmailJobData>): Promise<{ status: string }> {
    if (job.name !== JOBS.EMAIL_SEND)
      throw new UnrecoverableError(`Unknown email job "${job.name}"`);
    const attempts = job.opts.attempts ?? EMAIL_QUEUE_DEFAULTS.attempts;
    const finalAttempt = job.attemptsMade + 1 >= attempts;
    const outcome = await this.mail.deliver(job.data.emailLogId, finalAttempt);
    if (outcome.status !== 'failed') return { status: outcome.status };
    if (outcome.kind !== 'retry') throw new UnrecoverableError(outcome.error);
    throw new Error(outcome.error);
  }
}
