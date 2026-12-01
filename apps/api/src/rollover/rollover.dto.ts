import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class RolloverYearDto {
  @ApiPropertyOptional({
    example: 2026,
    description:
      'Year whose unused days carry into the next (default: last year; in December, this year)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  fromYear?: number;
}
