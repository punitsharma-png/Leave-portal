import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MAX_IMPORT_ROWS } from '../import/holiday-file.parser';
import { IMPORT_MODES, type ImportMode } from '../import/holiday-import.validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class YearQueryDto {
  @ApiPropertyOptional({ example: 2026, description: 'Defaults to the current year' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class CreateHolidayDto {
  @ApiProperty({ example: '2026-12-25' })
  @Matches(ISO_DATE, { message: 'date must be in YYYY-MM-DD format' })
  date!: string;

  @ApiProperty({ example: 'Christmas Day' })
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Name is required' })
  @MaxLength(100)
  name!: string;
}

export class UpdateHolidayDto {
  @ApiPropertyOptional({ example: '2026-12-25' })
  @IsOptional()
  @Matches(ISO_DATE, { message: 'date must be in YYYY-MM-DD format' })
  date?: string;

  @ApiPropertyOptional({ example: 'Christmas Day' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Name is required' })
  @MaxLength(100)
  name?: string;
}

/** Multipart fields sent with the file on /holidays/upload/preview. */
export class UploadPreviewDto {
  @ApiProperty({ example: 2026 })
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @ApiPropertyOptional({ enum: IMPORT_MODES, default: 'add' })
  @IsOptional()
  @IsIn(IMPORT_MODES)
  mode?: ImportMode;
}

export class ImportRowDto {
  @ApiProperty({ example: '2026-01-26' })
  @IsString()
  date!: string;

  @ApiProperty({ example: 'Republic Day' })
  @IsString()
  name!: string;
}

export class UploadConfirmDto {
  @ApiProperty({ example: 2026 })
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @ApiProperty({ enum: IMPORT_MODES })
  @IsIn(IMPORT_MODES)
  mode!: ImportMode;

  @ApiProperty({ type: [ImportRowDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_IMPORT_ROWS)
  @ValidateNested({ each: true })
  @Type(() => ImportRowDto)
  rows!: ImportRowDto[];
}

export class TemplateQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'], default: 'csv' })
  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: 'csv' | 'xlsx';

  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}
