import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'halfStep' })
class HalfStep implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'number' && Number.isInteger(value * 2);
  }
  defaultMessage(): string {
    return '$property must be in steps of 0.5 days';
  }
}

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateLeaveTypeDto {
  @ApiProperty({ example: 'Bereavement' })
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z][A-Za-z0-9 &()'-]{1,39}$/, {
    message: 'Name must be 2-40 characters and start with a letter',
  })
  name!: string;

  @ApiProperty({ example: 5, description: 'Yearly quota in days' })
  @IsNumber()
  @Min(0)
  @Max(365)
  @Validate(HalfStep)
  defaultDays!: number;

  @ApiPropertyOptional({
    default: true,
    description: 'false = no quota and no balance (like Unpaid); cannot be changed later',
  })
  @IsOptional()
  @IsBoolean()
  hasBalance?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Unused days carry forward at year end' })
  @IsOptional()
  @IsBoolean()
  carryForward?: boolean;
}

export class UpdateLeaveTypeDto {
  @ApiPropertyOptional({ example: 'Sick' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z][A-Za-z0-9 &()'-]{1,39}$/, {
    message: 'Name must be 2-40 characters and start with a letter',
  })
  name?: string;

  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  @Validate(HalfStep)
  defaultDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  carryForward?: boolean;

  @ApiPropertyOptional({ description: 'Deactivate instead of deleting' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: "Also set this year's allocation of every employee to the new quota",
  })
  @IsOptional()
  @IsBoolean()
  applyToCurrentYear?: boolean;
}

export class LeaveTypeQueryDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Type(() => String)
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  includeInactive?: boolean;
}
