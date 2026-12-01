import { Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { queueConfig } from './config/queue.config';

/**
 * Standalone worker: the same modules without the HTTP server, so only the BullMQ processors,
 * event listeners and schedulers run here. Run it with RUN_WORKERS=true, and set
 * RUN_WORKERS=false on the API so each job type is processed in one place.
 *
 *   npm run start:worker -w apps/api   (after npm run build)
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();
  const queue = app.get<ConfigType<typeof queueConfig>>(queueConfig.KEY);
  if (!queue.runWorkers) {
    await app.close();
    throw new Error(
      'worker.main needs RUN_WORKERS=true (set RUN_WORKERS=false on the API instead)',
    );
  }
  await app.init();
  new Logger('Worker').log(`Workers running (queue prefix "${queue.prefix}")`);
}

void bootstrap();
