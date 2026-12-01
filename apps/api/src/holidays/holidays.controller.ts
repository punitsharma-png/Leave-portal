import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import {
  CreateHolidayDto,
  TemplateQueryDto,
  UpdateHolidayDto,
  UploadConfirmDto,
  UploadPreviewDto,
  YearQueryDto,
} from './dto/holiday.dto';
import {
  type HolidayMutationResult,
  HolidaysService,
  type HolidayView,
  type ImportResult,
} from './holidays.service';
import type { ImportPreview } from './import/holiday-import.validator';

const MAX_UPLOAD_BYTES = 1024 * 1024; // 1 MB is plenty for a year of holidays

@ApiTags('holidays')
@Controller('holidays')
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  /** Any signed-in user: the apply form disables holiday dates. */
  @Get()
  @ApiOperation({ summary: 'Holidays of a year (any signed-in user)' })
  list(@Query() query: YearQueryDto): Promise<HolidayView[]> {
    return this.holidays.list(query.year ?? this.holidays.currentYear());
  }

  @Get('template')
  @RequirePermissions('holidays.manage')
  @ApiOperation({ summary: 'Download the upload template (CSV or XLSX)' })
  template(@Query() query: TemplateQueryDto): StreamableFile {
    const { buffer, fileName, contentType } = this.holidays.template(
      query.format ?? 'csv',
      query.year ?? this.holidays.currentYear(),
    );
    return new StreamableFile(buffer, {
      type: contentType,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  @Post()
  @RequirePermissions('holidays.manage')
  @ApiOperation({ summary: 'Add a holiday; recalculates affected pending requests' })
  create(
    @Body() dto: CreateHolidayDto,
    @CurrentUser() user: AuthUser,
  ): Promise<HolidayMutationResult> {
    return this.holidays.create(dto, user.id);
  }

  @Patch(':id')
  @RequirePermissions('holidays.manage')
  @ApiOperation({ summary: 'Edit a holiday' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateHolidayDto,
    @CurrentUser() user: AuthUser,
  ): Promise<HolidayMutationResult> {
    return this.holidays.update(id, dto, user.id);
  }

  @Delete(':id')
  @RequirePermissions('holidays.manage')
  @ApiOperation({ summary: 'Delete a holiday' })
  remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: AuthUser,
  ): Promise<HolidayMutationResult> {
    return this.holidays.remove(id, user.id);
  }

  @Post('upload/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('holidays.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'year'],
      properties: {
        file: { type: 'string', format: 'binary' },
        year: { type: 'integer', example: 2026 },
        mode: { type: 'string', enum: ['add', 'replace'], default: 'add' },
      },
    },
  })
  @ApiOperation({ summary: 'Parse and validate a CSV/XLSX file; nothing is saved' })
  preview(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadPreviewDto,
  ): Promise<ImportPreview> {
    return this.holidays.previewUpload(file, dto.year, dto.mode ?? 'add');
  }

  @Post('upload/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('holidays.manage')
  @ApiOperation({ summary: 'Save the previewed rows (add to existing, or replace the year)' })
  confirm(@Body() dto: UploadConfirmDto, @CurrentUser() user: AuthUser): Promise<ImportResult> {
    return this.holidays.confirmUpload(dto, user.id);
  }
}
