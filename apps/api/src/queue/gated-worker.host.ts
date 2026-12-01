import { WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { QueueConfig } from '../config/queue.config';

/**
 * Base class for every processor. Declare the processor with `autorun: false`
 * (`@Processor(QUEUES.X, { autorun: false })`); the worker then starts only when RUN_WORKERS is
 * true, so the API can leave the jobs to `worker.main.ts`. Schedulers are registered by the
 * process that runs the workers (check `runsWorkers`).
 */
export abstract class GatedWorkerHost extends WorkerHost implements OnApplicationBootstrap {
  protected readonly logger = new Logger(this.constructor.name);

  protected constructor(private readonly queueSettings: QueueConfig) {
    super();
  }

  protected get runsWorkers(): boolean {
    return this.queueSettings.runWorkers;
  }

  onApplicationBootstrap(): void {
    if (!this.runsWorkers) return;
    this.worker.run().catch((error: unknown) => {
      this.logger.error(`Worker stopped: ${(error as Error).message}`);
    });
  }
}
