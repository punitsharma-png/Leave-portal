import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { parseIsoDate } from '../common/dates';
import { type DashboardSummary, DashboardService, type Presence } from './dashboard.service';
import {
  type ActivityItem,
  type AttentionItem,
  StaffDashboardService,
  type TodayCounts,
  type Trend,
  type WhosOut,
} from './staff-dashboard.service';

export class PresenceQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-27',
    description:
      'Defaults to today (company time zone). A date whose colleagues the viewer may not see falls back to today.',
  })
  @IsOptional()
  @Matches(/^(\d{4}-\d{2}-\d{2}|today)$/, { message: 'date must be YYYY-MM-DD or "today"' })
  date?: string;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class TrendQueryDto {
  @ApiPropertyOptional({ example: '2026-06', description: 'First month (default: 5 months ago)' })
  @IsOptional()
  @Matches(MONTH, { message: 'from must be YYYY-MM' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-11', description: 'Last month (default: this month)' })
  @IsOptional()
  @Matches(MONTH, { message: 'to must be YYYY-MM' })
  to?: string;
}

export class ActivityQueryDto {
  @ApiPropertyOptional({ default: 20, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

@ApiTags('dashboard')
@Controller('dashboard')
@RequirePermissions('dashboard.view')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly staff: StaffDashboardService,
  ) {}

  @Get('summary')
  @ApiOperation({
    summary: 'Employee dashboard: my balances, paid total, Unpaid taken, WFH this month',
  })
  summary(@CurrentUser() user: AuthUser): Promise<DashboardSummary> {
    return this.dashboard.summary(user);
  }

  @Get('presence')
  @ApiOperation({
    summary:
      'Who is in office / WFH / on leave on a date (default today), by the presence visibility rules',
  })
  presence(@Query() query: PresenceQueryDto, @CurrentUser() user: AuthUser): Promise<Presence> {
    let date: Date;
    try {
      date =
        query.date && query.date !== 'today' ? parseIsoDate(query.date) : this.dashboard.today();
    } catch {
      throw new BadRequestException(`"${query.date}" is not a valid date`);
    }
    return this.dashboard.presence(date, user);
  }

  @Get('staff/today')
  @RequirePermissions('dashboard.view', 'dashboard.insights')
  @ApiOperation({
    summary: 'Staff: pending approvals I may decide, WFH / on leave / in office today',
  })
  today(@CurrentUser() user: AuthUser): Promise<TodayCounts> {
    return this.staff.todayCounts(user);
  }

  @Get('staff/attention')
  @RequirePermissions('dashboard.view', 'dashboard.insights')
  @ApiOperation({ summary: 'Staff: up to 10 "Needs attention" items, each with a deep link' })
  attention(@CurrentUser() user: AuthUser): Promise<AttentionItem[]> {
    return this.staff.attention(user);
  }

  @Get('staff/whos-out')
  @RequirePermissions('dashboard.view', 'dashboard.insights')
  @ApiOperation({ summary: "Staff: today's leave/WFH list and people away over the next 7 days" })
  whosOut(): Promise<WhosOut> {
    return this.staff.whosOut();
  }

  @Get('staff/trend')
  @RequirePermissions('dashboard.view', 'dashboard.insights')
  @ApiOperation({ summary: 'Staff: approved absence days per month by type (default 6 months)' })
  trend(@Query() query: TrendQueryDto): Promise<Trend> {
    return this.staff.trend(query.from, query.to);
  }

  @Get('staff/activity')
  @RequirePermissions('dashboard.view', 'dashboard.insights')
  @ApiOperation({ summary: 'Staff: recent activity from the audit log (Admin sees more)' })
  activity(
    @Query() query: ActivityQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<ActivityItem[]> {
    return this.staff.activity(user, query.limit ?? 20);
  }
}
