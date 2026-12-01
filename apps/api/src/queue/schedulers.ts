import type { Logger } from '@nestjs/common';
import type { Queue, RepeatOptions } from 'bullmq';
import type { JobName } from './queue.constants';

/**
 * Registers (or updates) a repeatable job. Upserting by a fixed scheduler id is idempotent, so
 * every start re-registers without creating duplicates. Never awaited by startup: while Redis is
 * down BullMQ queues the command and the app keeps booting.
 */
export function upsertSchedule(
  queue: Queue,
  name: JobName,
  repeat: Omit<RepeatOptions, 'key'>,
  logger: Logger,
): void {
  queue.upsertJobScheduler(name, repeat, { name, data: {} }).then(
    () => logger.log(`Scheduled ${queue.name}/${name}`),
    (error: unknown) =>
      logger.warn(`Could not schedule ${queue.name}/${name}: ${(error as Error).message}`),
  );
}
