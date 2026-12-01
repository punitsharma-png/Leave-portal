import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

const LOCATION_STATUSES = ['OK', 'DENIED', 'UNAVAILABLE', 'TIMEOUT'] as const;
export type LocationStatusInput = (typeof LOCATION_STATUSES)[number];

export class AttendanceStampDto {
  @ApiPropertyOptional({ enum: LOCATION_STATUSES, default: 'UNAVAILABLE' })
  @IsOptional()
  @IsIn(LOCATION_STATUSES)
  locationStatus?: LocationStatusInput;

  @ApiPropertyOptional({ example: 12.9716 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @ApiPropertyOptional({ example: 77.5946 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @ApiPropertyOptional({ example: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracyM?: number;

  @ApiPropertyOptional({ description: 'Set true when accepting the location notice on first check-in' })
  @IsOptional()
  @IsBoolean()
  consent?: boolean;
}

export class AttendanceMonthQueryDto {
  @ApiPropertyOptional({ example: '2026-12', description: 'YYYY-MM, defaults to current month' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/, { message: 'month must be YYYY-MM' })
  month?: string;
}

export class AttendanceDateQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01', description: 'YYYY-MM-DD, defaults to today' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}
