import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest, AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { PushPublicKeyDto, PushSubscriptionDto, PushUnsubscribeDto } from './dto/push.dto';
import { PushService } from './push.service';

/**
 * Push notifications for the signed-in user's own devices. No endpoint takes a user id: a device
 * is always saved for, or removed from, the authenticated user.
 */
@ApiTags('push')
@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('public-key')
  @ApiOperation({ summary: 'VAPID public key for subscribing (null when push is not set up)' })
  @ApiOkResponse({ type: PushPublicKeyDto })
  publicKey(): PushPublicKeyDto {
    return { publicKey: this.push.publicKey };
  }

  @Post('subscriptions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Receive my notifications on this device' })
  @ApiNoContentResponse()
  subscribe(
    @CurrentUser() user: AuthUser,
    @Body() dto: PushSubscriptionDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    const agent = req.headers['user-agent'];
    return this.push.subscribe(
      user.id,
      { endpoint: dto.endpoint, p256dh: dto.keys.p256dh, auth: dto.keys.auth },
      typeof agent === 'string' ? agent.slice(0, 300) : null,
    );
  }

  @Delete('subscriptions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Stop my notifications on this device' })
  @ApiNoContentResponse()
  unsubscribe(@CurrentUser() user: AuthUser, @Body() dto: PushUnsubscribeDto): Promise<void> {
    return this.push.unsubscribe(user.id, dto.endpoint);
  }
}
