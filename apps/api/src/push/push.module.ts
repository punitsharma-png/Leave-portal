import { Module } from '@nestjs/common';
import { PushController } from './push.controller';
import { PushProcessor } from './push.processor';
import { PUSH_SENDER, WebPushSender } from './push-sender';
import { PushService } from './push.service';

/**
 * Web Push. The notifications module hands every new in-app row to PushService.deliver; this
 * module never creates notifications itself. The sender is a token so tests can replace it.
 */
@Module({
  controllers: [PushController],
  providers: [PushService, PushProcessor, { provide: PUSH_SENDER, useClass: WebPushSender }],
  exports: [PushService],
})
export class PushModule {}
