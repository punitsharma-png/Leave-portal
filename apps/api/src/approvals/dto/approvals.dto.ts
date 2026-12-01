import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export const APPROVAL_TABS = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ApprovalTab = (typeof APPROVAL_TABS)[number];
/** PLAN: planned leave only; LEAVE / WFH / HALF_DAY: single requests only; none: both. */
export const TYPE_FILTERS = ['LEAVE', 'WFH', 'HALF_DAY', 'PLAN'] as const;
export type TypeFilter = (typeof TYPE_FILTERS)[number];

/**
 * Deep-link flags from the staff dashboard's "Needs attention":
 *  WFH_LIMIT     over the monthly WFH limit (Request.exceedsWfhLimit)
 *  OVER_BALANCE  more leave than the balance allows (Request.overBalance)
 *  OLD_PENDING   pending longer than the pendingAlertDays setting
 *  LINKED_HR     from an HR person's own (linked) employee account
 */
export const APPROVAL_FLAGS = ['WFH_LIMIT', 'OVER_BALANCE', 'OLD_PENDING', 'LINKED_HR'] as const;
export type ApprovalFlag = (typeof APPROVAL_FLAGS)[number];

export class ApprovalsQueryDto {
  @ApiPropertyOptional({ enum: APPROVAL_TABS, default: 'PENDING' })
  @IsOptional()
  @IsIn(APPROVAL_TABS)
  status?: ApprovalTab;

  @ApiPropertyOptional({ description: 'Search employee name or code' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({ enum: TYPE_FILTERS })
  @IsOptional()
  @IsIn(TYPE_FILTERS)
  type?: TypeFilter;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  leaveTypeId?: number;

  @ApiPropertyOptional({ enum: APPROVAL_FLAGS })
  @IsOptional()
  @IsIn(APPROVAL_FLAGS)
  flag?: ApprovalFlag;

  @ApiPropertyOptional({ description: 'One request (deep link from the activity feed)' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({
    description: 'One planned leave (deep link from a notification or email)',
  })
  @IsOptional()
  @IsUUID()
  plan?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'Requests overlapping [from, to]' })
  @IsOptional()
  @Matches(ISO_DATE, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(ISO_DATE, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({ enum: ['all', 'team'], default: 'all' })
  @IsOptional()
  @IsIn(['all', 'team'])
  scope?: 'all' | 'team';
}

export class ApproveDto {
  @ApiPropertyOptional({ example: 'Enjoy!' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class RequiredCommentDto {
  @ApiProperty({ example: 'Release week, please pick other dates' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'A comment of at least 3 characters is required' })
  @MaxLength(500)
  comment!: string;
}
