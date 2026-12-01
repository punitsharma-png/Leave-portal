import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { addDays, parseIsoDate } from '../common/dates';
import { EmailLogQueryDto, SendTestEmailDto } from './dto/admin-email.dto';
import { EmailLogService, type EmailLogView } from './email-log.service';
import { type EmailStatusView, MailService } from './mail.service';

@ApiTags('admin / email')
@Controller('admin/email')
@RequirePermissions('settings.manage')
export class AdminEmailController {
  constructor(
    private readonly mail: MailService,
    private readonly logs: EmailLogService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Transport, sender, last successful send, failures in 24 h' })
  status(): Promise<EmailStatusView> {
    return this.mail.status();
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a test email now (recorded in the email log)' })
  test(@Body() dto: SendTestEmailDto, @CurrentUser() user: AuthUser): Promise<EmailLogView> {
    return this.mail.sendTest(dto.to, user.name);
  }

  @Get('logs')
  @ApiOperation({ summary: 'Email log, newest first (filters: status, template, dates)' })
  list(
    @Query() query: EmailLogQueryDto,
  ): Promise<{ items: EmailLogView[]; nextCursor: string | null }> {
    const from = query.from ? parseIsoDate(query.from) : undefined;
    const to = query.to ? addDays(parseIsoDate(query.to), 1) : undefined;
    if (from && to && to <= from) throw new BadRequestException('"to" must be on or after "from"');
    return this.logs.list({
      status: query.status,
      template: query.template,
      from,
      to,
      cursor: query.cursor,
      limit: query.limit,
    });
  }

  @Post('logs/:id/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Queue a failed email again' })
  retry(@Param('id', new ParseUUIDPipe()) id: string): Promise<EmailLogView> {
    return this.mail.retry(id);
  }
}
