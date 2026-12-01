import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { HalfDaySession, RequestType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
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

export class RequestDraftDto {
  @ApiProperty({ enum: RequestType, example: RequestType.LEAVE })
  @IsEnum(RequestType)
  type!: RequestType;

  @ApiPropertyOptional({ example: 2, description: 'Required for LEAVE, must be empty for WFH' })
  @IsOptional()
  @IsInt()
  @Min(1)
  leaveTypeId?: number | null;

  @ApiProperty({ example: '2026-12-07' })
  @Matches(ISO_DATE, { message: 'startDate must be in YYYY-MM-DD format' })
  startDate!: string;

  @ApiProperty({ example: '2026-12-08' })
  @Matches(ISO_DATE, { message: 'endDate must be in YYYY-MM-DD format' })
  endDate!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isHalfDay?: boolean;

  @ApiPropertyOptional({ enum: HalfDaySession })
  @IsOptional()
  @IsEnum(HalfDaySession)
  halfDaySession?: HalfDaySession | null;

  @ApiPropertyOptional({ example: 'Family function' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  reason?: string | null;

  @ApiPropertyOptional({
    description:
      'HR/Admin only: reason for overriding an overridable rule (overlap, balance, past date)',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(5, { message: 'Override reason must be at least 5 characters' })
  @MaxLength(500)
  overrideReason?: string;
}

export class PreviewRequestDto extends RequestDraftDto {
  @ApiPropertyOptional({
    description: 'When editing, the request being edited (excluded from overlap/balance)',
  })
  @IsOptional()
  @IsUUID()
  requestId?: string;
}

export class UpdateRequestDto extends PartialType(RequestDraftDto) {}

export class CancelRequestDto {
  @ApiPropertyOptional({ example: 'Plans changed' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  comment?: string;
}
