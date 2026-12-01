import { Controller, Get, HttpCode, HttpStatus, Post, Query, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, Matches, MinLength } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Public } from '../auth/decorators';
import { type CalendarMonth, CalendarService } from './calendar.service';

export class CalendarQueryDto {
  @ApiProperty({ example: '2026-11' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be in YYYY-MM format' })
  month!: string;
}

export class IcalQueryDto {
  @ApiProperty({ description: 'Per-user iCal subscription token' })
  @IsString()
  @MinLength(16)
  token!: string;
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

  @Get('ical-url')
  @ApiOperation({ summary: 'Get or create the signed-in user iCal subscription URL' })
  icalUrl(@CurrentUser() user: AuthUser): Promise<{ token: string; path: string }> {
    return this.calendar.ensureIcalToken(user.id);
  }

  @Post('ical-token/rotate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate the iCal token (revokes any previously shared URL)' })
  rotateIcal(@CurrentUser() user: AuthUser): Promise<{ token: string; path: string }> {
    return this.calendar.ensureIcalToken(user.id, true);
  }

  @Public()
  @Get('ical')
  @ApiOperation({ summary: 'Public token-authenticated iCalendar (.ics) feed' })
  async ical(@Query() query: IcalQueryDto): Promise<StreamableFile> {
    const body = await this.calendar.icalFeed(query.token);
    return new StreamableFile(Buffer.from(body, 'utf8'), {
      type: 'text/calendar; charset=utf-8',
      disposition: 'attachment; filename="leave-portal.ics"',
    });
  }
}
