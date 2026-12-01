import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { type CalendarMonth, CalendarService } from './calendar.service';

export class CalendarQueryDto {
  @ApiProperty({ example: '2026-11' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be in YYYY-MM format' })
  month!: string;
}

@ApiTags('calendar')
@Controller('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  /** Any signed-in user: used by both the dashboard and the apply page. */
  @Get()
  @ApiOperation({ summary: 'Month view: weekends, holidays and approved leave/WFH per day' })
  month(@Query() query: CalendarQueryDto, @CurrentUser() user: AuthUser): Promise<CalendarMonth> {
    return this.calendar.month(query.month, user);
  }
}
