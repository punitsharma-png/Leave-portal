import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import {
  AttendanceDateQueryDto,
  AttendanceMonthQueryDto,
  AttendanceStampDto,
} from './dto/attendance.dto';
import {
  type AttendanceRecordView,
  type CalendarAttendanceView,
  AttendanceService,
  type MyAttendanceView,
  type TeamAttendanceView,
  type TodayAttendanceView,
} from './attendance.service';

@ApiTags('attendance')
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('today')
  @RequirePermissions('attendance.mark')
  @ApiOperation({ summary: "Today's check-in state and policy for the signed-in employee" })
  today(@CurrentUser() user: AuthUser): Promise<TodayAttendanceView> {
    return this.attendance.today(user);
  }

  @Post('check-in')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('attendance.mark')
  @ApiOperation({ summary: 'Record check-in for today' })
  checkIn(
    @Body() dto: AttendanceStampDto,
    @CurrentUser() user: AuthUser,
  ): Promise<AttendanceRecordView> {
    return this.attendance.checkIn(user, dto);
  }

  @Post('check-out')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('attendance.mark')
  @ApiOperation({ summary: 'Record check-out and compute worked duration for today' })
  checkOut(
    @Body() dto: AttendanceStampDto,
    @CurrentUser() user: AuthUser,
  ): Promise<AttendanceRecordView> {
    return this.attendance.checkOut(user, dto);
  }

  @Get('mine')
  @RequirePermissions('attendance.mark')
  @ApiOperation({ summary: 'Monthly attendance history and summary for the signed-in employee' })
  mine(
    @Query() query: AttendanceMonthQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<MyAttendanceView> {
    return this.attendance.mine(user, query.month);
  }

  @Get('calendar')
  @RequirePermissions('attendance.mark')
  @ApiOperation({ summary: "The signed-in employee's own attendance mark for each day of a month" })
  calendar(
    @Query() query: AttendanceMonthQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<CalendarAttendanceView> {
    return this.attendance.calendarMarks(user, query.month);
  }

  @Get('team')
  @RequirePermissions('attendance.view_all')
  @ApiOperation({ summary: 'Team attendance for a given date (HR / Admin)' })
  team(@Query() query: AttendanceDateQueryDto): Promise<TeamAttendanceView> {
    return this.attendance.team(query.date);
  }
}
