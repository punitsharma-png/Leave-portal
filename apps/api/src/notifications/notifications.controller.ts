import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type MessageEvent,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  Sse,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import type { AuthenticatedRequest, AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import {
  MarkAllReadDto,
  NotificationPageDto,
  NotificationsQueryDto,
  NotificationViewDto,
  UnreadCountDto,
} from './dto/notifications.dto';
import { NotificationStreamService } from './notification-stream.service';
import {
  type NotificationPage,
  NotificationsService,
  type NotificationView,
} from './notifications.service';

/**
 * The signed-in user's own notifications. No endpoint accepts a user id: the recipient is always
 * the authenticated user, so nobody can read or mark another person's notifications.
 */
@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly stream: NotificationStreamService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'My notifications, newest first (cursor pagination)' })
  @ApiOkResponse({ type: NotificationPageDto })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: NotificationsQueryDto,
  ): Promise<NotificationPage> {
    return this.notifications.list(user.id, {
      cursor: query.cursor,
      unreadOnly: query.unread,
      limit: query.limit,
    });
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'How many of my notifications are unread' })
  @ApiOkResponse({ type: UnreadCountDto })
  async unreadCount(@CurrentUser() user: AuthUser): Promise<UnreadCountDto> {
    return { count: await this.notifications.unreadCount(user.id) };
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all my notifications read' })
  @ApiOkResponse({ type: MarkAllReadDto })
  async readAll(@CurrentUser() user: AuthUser): Promise<MarkAllReadDto> {
    return { updated: await this.notifications.markAllRead(user.id) };
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark one of my notifications read' })
  @ApiOkResponse({ type: NotificationViewDto })
  read(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<NotificationView> {
    return this.notifications.markRead(user.id, id);
  }

  @Sse('stream')
  @ApiOperation({
    summary: 'Live notifications (Server-Sent Events)',
    description:
      'Events: `ready`, `notification` (a new notification), `heartbeat` every 25 s, and ' +
      '`session-expired` when the access token runs out (refresh, then reconnect).',
  })
  @ApiProduces('text/event-stream')
  live(
    @CurrentUser() user: AuthUser,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Observable<MessageEvent> {
    // Proxies (the web app's /api rewrite, nginx) must pass events through unbuffered.
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    return this.stream.stream(user.id, req.sessionExpiresAt ?? null);
  }
}
