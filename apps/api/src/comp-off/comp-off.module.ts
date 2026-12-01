import { Module } from '@nestjs/common';
import { HolidaysModule } from '../holidays/holidays.module';
import { RequestsModule } from '../requests/requests.module';
import { CompOffController } from './comp-off.controller';
import { CompOffService } from './comp-off.service';

@Module({
  imports: [RequestsModule, HolidaysModule],
  controllers: [CompOffController],
  providers: [CompOffService],
})
export class CompOffModule {}
