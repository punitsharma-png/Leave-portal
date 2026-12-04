import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { type Job, UnrecoverableError } from 'bullmq';
import { queueConfig } from '../config/queue.config';
import { GatedWorkerHost } from '../queue/gated-worker.host';
import { JOBS, QUEUES } from '../queue/queue.constants';
import { type PushJobData, PushService, type PushSendSummary } from './push.service';

/** `push/push-send`: one notification to every device of its recipient (3 tries, backoff). */
@Processor(QUEUES.PUSH, { autorun: false, concurrency: 5 })
export class PushProcessor extends GatedWorkerHost {
  constructor(
    @Inject(queueConfig.KEY) queueSettings: ConfigType<typeof queueConfig>,
    private readonly push: PushService,
  ) {
    super(queueSettings);
  }

  async process(job: Job<PushJobData>): Promise<PushSendSummary> {
    if (job.name !== JOBS.PUSH_SEND) throw new UnrecoverableError(`Unknown job "${job.name}"`);
    return this.push.send(job.data.notificationId);
  }
}
