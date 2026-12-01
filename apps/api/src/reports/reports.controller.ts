import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireAnyPermission } from '../auth/decorators';
import { AttendanceReportQueryDto, LeaveReportQueryDto } from './dto/reports.dto';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('leave-summary')
  @RequireAnyPermission('dashboard.insights', 'balances.manage')
  @ApiOperation({ summary: 'Download leave & WFH summary report as CSV or XLSX' })
  async leaveSummary(@Query() query: LeaveReportQueryDto): Promise<StreamableFile> {
    const file = await this.reports.leaveSummary(query);
    return new StreamableFile(file.buffer, {
      type: file.contentType,
      disposition: `attachment; filename="${file.fileName}"`,
    });
  }

  @Get('attendance')
  @RequireAnyPermission('attendance.view_all', 'dashboard.insights')
  @ApiOperation({ summary: 'Download monthly attendance report as CSV or XLSX' })
  async attendance(@Query() query: AttendanceReportQueryDto): Promise<StreamableFile> {
    const file = await this.reports.attendanceSummary(query);
    return new StreamableFile(file.buffer, {
      type: file.contentType,
      disposition: `attachment; filename="${file.fileName}"`,
    });
  }
}
