import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { type Permission, PERMISSIONS } from '../../common/permissions';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateRoleDto {
  @ApiProperty({ example: 'TEAM_LEAD' })
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z][A-Za-z0-9 _-]{1,39}$/, {
    message:
      'Role name must be 2-40 characters: letters, numbers, spaces, - or _, starting with a letter',
  })
  name!: string;

  @ApiPropertyOptional({ example: 'Leads a team; can approve requests' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiProperty({ enum: PERMISSIONS, isArray: true, example: ['dashboard.view', 'leave.apply'] })
  @IsArray()
  @ArrayUnique()
  @IsIn(PERMISSIONS, { each: true, message: 'Unknown permission: $value' })
  permissions!: Permission[];
}

export class UpdateRoleDto extends PartialType(CreateRoleDto) {}
