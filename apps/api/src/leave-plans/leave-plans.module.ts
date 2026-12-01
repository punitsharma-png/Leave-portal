import { Module } from '@nestjs/common';
import { HolidaysModule } from '../holidays/holidays.module';
import { RequestsModule } from '../requests/requests.module';
import { WfhLimitModule } from '../requests/wfh-limit.module';
import { LeavePlansController } from './leave-plans.controller';
import { LeavePlansService } from './leave-plans.service';
import { PlanDecisionsService } from './plan-decisions.service';
import { PlanEvaluator } from './plan-evaluator.service';
import { PlanScheduler } from './plan-scheduler.service';
import { PlansProcessor } from './processors/plans.processor';

/** Planned leave. Emits plan.* events only; never imports notifications or mail. */
@Module({
  imports: [RequestsModule, HolidaysModule, WfhLimitModule],
  controllers: [LeavePlansController],
  providers: [
    LeavePlansService,
    PlanDecisionsService,
    PlanEvaluator,
    PlanScheduler,
    PlansProcessor,
  ],
  exports: [LeavePlansService, PlanDecisionsService],
})
export class LeavePlansModule {}
