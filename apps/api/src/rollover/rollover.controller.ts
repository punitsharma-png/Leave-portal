import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../auth/decorators';
import type { AppEnv } from '../config/env.validation';
import { RolloverYearDto } from './rollover.dto';
import {
  type RolloverMarker,
  type RolloverPreview,
  type RolloverResult,
  RolloverService,
} from './rollover.service';

@ApiTags('rollover')
@Controller()
export class RolloverController {
  constructor(
    private readonly rollover: RolloverService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  @Get('rollover/status')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Whether the year-end rollover has been done for a year' })
  status(
    @Query() query: RolloverYearDto,
  ): Promise<{ fromYear: number; toYear: number; done: RolloverMarker | null }> {
    return this.rollover.status(query.fromYear);
  }

  @Post('rollover/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Dry run: what each employee would carry into next year (no changes)' })
  preview(@Body() dto: RolloverYearDto): Promise<RolloverPreview> {
    return this.rollover.preview(dto.fromYear);
  }

  @Post('rollover/run')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Run the year-end rollover (once per year; audit-logged)' })
  run(@Body() dto: RolloverYearDto, @CurrentUser() user: AuthUser): Promise<RolloverResult> {
    return this.rollover.run(dto.fromYear ?? this.rollover.defaultFromYear(), user, 'manual');
  }

  @Post('cron/rollover')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: 'x-cron-secret', required: true, description: 'Must equal CRON_SECRET' })
  @ApiOperation({
    summary: 'Scheduler entry point (e.g. every 1 January): runs the rollover once, then no-ops',
  })
  async cron(
    @Headers('x-cron-secret') secret: string | undefined,
  ): Promise<{ fromYear: number; alreadyDone: boolean; carried?: number; employees?: number }> {
    const expected = this.config.get('CRON_SECRET', { infer: true });
    if (!expected) throw new ServiceUnavailableException('The cron endpoint is not configured');
    const given = Buffer.from(secret ?? '');
    const wanted = Buffer.from(expected);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      throw new UnauthorizedException('Invalid cron secret');
    }
    const out = await this.rollover.runFromCron();
    return {
      fromYear: out.fromYear,
      alreadyDone: out.alreadyDone,
      ...(out.result
        ? { carried: out.result.totals.carried, employees: out.result.totals.employees }
        : {}),
    };
  }
}
