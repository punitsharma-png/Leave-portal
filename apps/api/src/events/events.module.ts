import { Global, Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { DomainEventsService } from './domain-events.service';

@Global()
@Module({
  imports: [
    EventEmitterModule.forRoot({
      // A listener error must not crash the process or reach the emitter.
      ignoreErrors: true,
    }),
  ],
  providers: [DomainEventsService],
  exports: [DomainEventsService],
})
export class EventsModule {}
