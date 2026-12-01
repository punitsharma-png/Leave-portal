import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateCompOffDto {
  @ApiProperty({ example: '2026-11-29', description: 'Weekend or company holiday date worked' })
  @Matches(ISO_DATE, { message: 'workDate must be YYYY-MM-DD' })
  workDate!: string;

  @ApiProperty({ enum: [0.5, 1], example: 1 })
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @Max(1)
  days!: number;

  @ApiProperty({ example: 'Production release support on Saturday' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'Reason must be at least 3 characters' })
  @MaxLength(300)
  reason!: string;
}

export class CompOffQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' })
  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED'])
  status?: 'PENDING' | 'APPROVED' | 'REJECTED';
}

export class DecideCompOffDto {
  @ApiPropertyOptional({ example: 'Verified on release call' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectCompOffDto {
  @ApiProperty({ example: 'No deployment scheduled on that date' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'A reason of at least 3 characters is required' })
  @MaxLength(500)
  note!: string;
}
