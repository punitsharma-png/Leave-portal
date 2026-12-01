import { registerAs } from '@nestjs/config';
import { validateEnv } from './env.validation';

export interface QueueConfig {
  prefix: string;
  /** start the BullMQ workers in this process */
  runWorkers: boolean;
}

export const queueConfig = registerAs('queue', (): QueueConfig => {
  const env = validateEnv(process.env);
  return { prefix: env.QUEUE_PREFIX, runWorkers: env.RUN_WORKERS };
});
