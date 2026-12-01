import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import type { SettingsShape } from './settings.defaults';
import { isSettingKey, SettingsService } from './settings.service';

export class UpdateSettingDto {
  @ApiProperty({ description: 'New value; its shape depends on the key', example: [0, 6] })
  // @Allow, not @IsDefined: null is a valid value (e.g. wfhMonthlyLimit = no limit).
  // The per-key parser in SettingsService does the real validation.
  @Allow()
  value!: unknown;
}

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** Any signed-in user: the apply form needs weekend days, half-day rules, etc. */
  @Get()
  @ApiOperation({ summary: 'All settings (readable by any signed-in user)' })
  getAll(): SettingsShape {
    return this.settings.getAll();
  }

  @Patch(':key')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Update one setting (audit-logged)' })
  async update(
    @Param('key') key: string,
    @Body() dto: UpdateSettingDto,
    @CurrentUser() user: AuthUser,
  ): Promise<{ key: string; value: unknown }> {
    if (!isSettingKey(key)) throw new NotFoundException(`Unknown setting "${key}"`);
    if (dto.value === undefined) {
      throw new BadRequestException('value is required (use null to clear an optional limit)');
    }
    return { key, value: await this.settings.update(key, dto.value, user.id) };
  }

  @Post('reset')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Reset every setting to its default (audit-logged)' })
  reset(@CurrentUser() user: AuthUser): Promise<SettingsShape> {
    return this.settings.resetToDefaults(user.id);
  }
}
