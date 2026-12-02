import { Controller, Get, Headers, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { verifyCronSecret } from '../common/cron-secret';
import type { AppEnv } from '../config/env.validation';
import { PlanDecisionsService } from '../leave-plans/plan-decisions.service';
import { MailService } from '../mail/mail.service';
import { MaintenanceProcessor, type PurgeResult } from './maintenance.processor';

export interface MaintenanceCronResult {
  plansHandled: number;
  requeuedEmails: number;
  purged: PurgeResult;
}

@ApiTags('maintenance')
@Controller()
export class MaintenanceController {
  constructor(
    private readonly maintenance: MaintenanceProcessor,
    private readonly plans: PlanDecisionsService,
    private readonly mail: MailService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  @Get('cron/maintenance')
  @Public()
  @ApiHeader({
    name: 'authorization',
    required: false,
    description: 'Bearer <CRON_SECRET> (Vercel Cron)',
  })
  @ApiHeader({ name: 'x-cron-secret', required: false, description: 'Must equal CRON_SECRET' })
  @ApiOperation({
    summary: 'Daily cron entry point (Vercel Cron GET): sweeps overdue plans, emails, and purges',
  })
  runGet(
    @Headers('x-cron-secret') secret: string | undefined,
    @Headers('authorization') authorization: string | undefined,
  ): Promise<MaintenanceCronResult> {
    return this.execute(secret, authorization);
  }

  @Post('cron/maintenance')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: 'x-cron-secret', required: false, description: 'Must equal CRON_SECRET' })
  @ApiOperation({
    summary: 'Manual/external cron entry point: sweeps overdue plans, emails, and purges',
  })
  runPost(
    @Headers('x-cron-secret') secret: string | undefined,
    @Headers('authorization') authorization: string | undefined,
  ): Promise<MaintenanceCronResult> {
    return this.execute(secret, authorization);
  }

  private async execute(
    secret: string | undefined,
    authorization: string | undefined,
  ): Promise<MaintenanceCronResult> {
    verifyCronSecret(this.config.get('CRON_SECRET', { infer: true }), { secret, authorization });
    const plansHandled = await this.plans.sweep();
    const requeuedEmails = await this.mail.requeueStuck();
    const purged = await this.maintenance.purge();
    return { plansHandled, requeuedEmails, purged };
  }
}
