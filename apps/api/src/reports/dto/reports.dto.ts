import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export class LeaveReportQueryDto {
  @ApiPropertyOptional({ example: '2026-01', description: 'YYYY-MM start month (inclusive)' })
  @IsOptional()
  @Matches(MONTH_RE, { message: 'from must be YYYY-MM' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12', description: 'YYYY-MM end month (inclusive)' })
  @IsOptional()
  @Matches(MONTH_RE, { message: 'to must be YYYY-MM' })
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({ enum: ['csv', 'xlsx'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx';
}

export class AttendanceReportQueryDto {
  @ApiPropertyOptional({ example: '2026-12', description: 'YYYY-MM month' })
  @IsOptional()
  @Matches(MONTH_RE, { message: 'month must be YYYY-MM' })
  month?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({ enum: ['csv', 'xlsx'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx';
}
