import { Global, Module } from '@nestjs/common';
import { SettingsController } from './settings.controller';
import { SettingsSyncService } from './settings-sync.service';
import { SettingsService } from './settings.service';

@Global()
@Module({
  controllers: [SettingsController],
  providers: [SettingsService, SettingsSyncService],
  exports: [SettingsService],
})
export class SettingsModule {}
