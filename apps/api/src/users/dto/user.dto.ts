import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  IsUUID,
  NotEquals,
  ValidateIf,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const lower = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
const emptyToNull = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && value.trim() === ''
    ? null
    : typeof value === 'string'
      ? value.trim()
      : value;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,72}$/;
const PASSWORD_MESSAGE = 'Password must be 8-72 characters with at least one letter and one number';

@ValidatorConstraint({ name: 'halfStep' })
class HalfStep implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'number' && Number.isInteger(value * 2);
  }
  defaultMessage(): string {
    return '$property must be in steps of 0.5 days';
  }
}

class UserProfileFields {
  @ApiProperty({ example: 'EMP007' })
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9-]{2,20}$/, { message: 'Employee ID must be 2-20 letters, numbers or -' })
  empCode!: string;

  @ApiProperty({ example: 'Asha Rao' })
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'Name must be at least 2 characters' })
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'asha@acme.test' })
  @Transform(lower)
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(150)
  email!: string;

  @ApiPropertyOptional({ example: '9800000017' })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(/^[0-9+\-\s]{7,20}$/, { message: 'Enter a valid mobile number' })
  mobile?: string | null;

  @ApiPropertyOptional({ example: '1995-04-12' })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(ISO_DATE, { message: 'Date of birth must be YYYY-MM-DD' })
  dob?: string | null;

  @ApiPropertyOptional({ example: 'Engineering' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(100)
  department?: string | null;

  @ApiPropertyOptional({ example: 'Software Engineer' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(100)
  designation?: string | null;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(ISO_DATE, { message: 'Joining date must be YYYY-MM-DD' })
  joiningDate?: string | null;

  @ApiPropertyOptional({ description: 'Reporting manager user ID (null to clear)' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  managerId?: string | null;
}

export class CreateUserDto extends UserProfileFields {
  @ApiProperty({ example: 3 })
  @IsInt()
  @Min(1)
  roleId!: number;

  @ApiProperty({
    example: 'a-temporary-password1',
    format: 'password',
    description: 'Initial password (never shown again; the user can change it by email link)',
  })
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password!: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9-]{2,20}$/, { message: 'Employee ID must be 2-20 letters, numbers or -' })
  empCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(lower)
  @IsEmail({}, { message: 'Enter a valid email address' })
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(/^[0-9+\-\s]{7,20}$/, { message: 'Enter a valid mobile number' })
  mobile?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(ISO_DATE, { message: 'Date of birth must be YYYY-MM-DD' })
  dob?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(100)
  department?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(100)
  designation?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(ISO_DATE, { message: 'Joining date must be YYYY-MM-DD' })
  joiningDate?: string | null;

  @ApiPropertyOptional({ description: 'Reporting manager user ID (null to clear)' })
  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  managerId?: string | null;
}

export class UserStatusDto {
  @ApiProperty() @IsBoolean() isActive!: boolean;
}

export class ResetPasswordDto {
  @ApiProperty({ example: 'a-new-password1', format: 'password' })
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password!: string;
}

export class AssignRoleDto {
  @ApiProperty({ example: 2 }) @IsInt() @Min(1) roleId!: number;
}

export class LinkedAccountDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The same person's employee account; null to unlink",
  })
  @Allow()
  @ValidateIf((o: LinkedAccountDto) => o.linkedUserId !== null)
  @IsUUID('all', { message: 'linkedUserId must be a user id or null' })
  linkedUserId!: string | null;
}

export class UsersQueryDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(100) q?: string;

  @ApiPropertyOptional({ enum: ['active', 'inactive', 'all'], default: 'all' })
  @IsOptional()
  @IsIn(['active', 'inactive', 'all'])
  status?: 'active' | 'inactive' | 'all';
}

export class BalancesQueryDto {
  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class AdjustBalanceDto {
  @ApiProperty({ example: 2, description: 'Days to add (positive) or remove (negative)' })
  @IsNumber()
  @NotEquals(0, { message: 'Adjustment cannot be zero' })
  @Min(-365)
  @Max(365)
  @Validate(HalfStep)
  delta!: number;

  @ApiProperty({ example: 'Compensation for weekend work' })
  @Transform(trim)
  @IsString()
  @MinLength(3, { message: 'A reason of at least 3 characters is required' })
  @MaxLength(300)
  reason!: string;
}
