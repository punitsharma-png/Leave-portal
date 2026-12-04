import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { DefaultJobOptions } from 'bullmq';
import { queueConfig } from '../config/queue.config';
import { redisConfig } from '../config/redis.config';
import { EMAIL_QUEUE_DEFAULTS, QUEUES } from './queue.constants';
import { RedisService } from './redis.service';

const DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};

const EMAIL_JOB_OPTIONS: DefaultJobOptions = {
  attempts: EMAIL_QUEUE_DEFAULTS.attempts,
  backoff: { type: 'exponential', delay: EMAIL_QUEUE_DEFAULTS.backoffMs },
  removeOnComplete: { count: EMAIL_QUEUE_DEFAULTS.keepCompleted },
  removeOnFail: { count: EMAIL_QUEUE_DEFAULTS.keepFailed },
};

/**
 * BullMQ connection and the four queues, available everywhere. Processors live in their
 * feature modules and extend GatedWorkerHost (RUN_WORKERS decides whether they start here).
 */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [redisConfig.KEY, queueConfig.KEY],
      useFactory: (
        redis: ConfigType<typeof redisConfig>,
        queue: ConfigType<typeof queueConfig>,
      ) => ({
        connection: redis.options,
        prefix: queue.prefix,
      }),
    }),
    BullModule.registerQueue(
      { name: QUEUES.EMAIL, defaultJobOptions: EMAIL_JOB_OPTIONS },
      { name: QUEUES.NOTIFICATIONS, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: QUEUES.PLANS, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: QUEUES.MAINTENANCE, defaultJobOptions: DEFAULT_JOB_OPTIONS },
      { name: QUEUES.PUSH, defaultJobOptions: DEFAULT_JOB_OPTIONS },
    ),
  ],
  providers: [RedisService],
  exports: [BullModule, RedisService],
})
export class QueueModule {}
