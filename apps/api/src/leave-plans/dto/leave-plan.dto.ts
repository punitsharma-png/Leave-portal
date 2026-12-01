import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HalfDaySession } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { PlanAction } from '../plan-segments';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLAN_ACTIONS: readonly PlanAction[] = ['LEAVE', 'WFH', 'OFFICE'];
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class PlanDayDto {
  @ApiProperty({ example: '2026-12-07' })
  @Matches(ISO_DATE, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiProperty({ enum: PLAN_ACTIONS })
  @IsIn(PLAN_ACTIONS)
  action!: PlanAction;

  @ApiPropertyOptional({ description: 'Required for LEAVE' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  leaveTypeId?: number;

  @ApiPropertyOptional({ enum: HalfDaySession })
  @IsOptional()
  @IsEnum(HalfDaySession)
  halfDay?: HalfDaySession;
}

export class PlanDraftDto {
  @ApiProperty({ example: '2026-12-07' })
  @Matches(ISO_DATE, { message: 'startDate must be YYYY-MM-DD' })
  startDate!: string;

  @ApiProperty({ example: '2026-12-11' })
  @Matches(ISO_DATE, { message: 'endDate must be YYYY-MM-DD' })
  endDate!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiProperty({ type: [PlanDayDto], description: 'Working days not listed count as Office' })
  @IsArray()
  @ArrayMaxSize(400)
  @ValidateNested({ each: true })
  @Type(() => PlanDayDto)
  days!: PlanDayDto[];
}

export class PlanCommentDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class RequiredPlanCommentDto {
  @ApiProperty({ maxLength: 500, description: 'Required' })
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'A comment is required' })
  @MaxLength(500)
  comment!: string;
}
