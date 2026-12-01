import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import type { AppEnv } from '../config/env.validation';
import { AuthService, type TokenPair } from './auth.service';
import { ACCESS_COOKIE, type AuthUser, REFRESH_COOKIE, SESSION_COOKIE } from './auth.types';
import { CurrentUser, Public } from './decorators';
import { LoginDto } from './dto/login.dto';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  MessageDto,
  RequestPasswordChangeDto,
  ResetPasswordWithTokenDto,
  TokenQueryDto,
  ValidTokenDto,
} from './dto/password-reset.dto';
import { FORGOT_PASSWORD_MESSAGE, PasswordResetService } from './password-reset.service';

/** The reset pages and answers must never be cached, and the token must not leak in a Referer. */
const NoStoreNoReferrer = (): MethodDecorator =>
  applyDecorators(
    Header('Cache-Control', 'no-store'),
    Header('Referrer-Policy', 'no-referrer'),
  ) as MethodDecorator;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly auth: AuthService,
    private readonly passwordReset: PasswordResetService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log in; sets httpOnly access and refresh cookies' })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: AuthUser }> {
    const { user, tokens } = await this.auth.login(dto.email, dto.password);
    this.setCookies(res, tokens);
    return { user };
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate tokens using the refresh cookie' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: AuthUser }> {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const token = cookies?.[REFRESH_COOKIE];
    if (!token) throw new UnauthorizedException('Session expired, please log in again');
    try {
      const { user, tokens } = await this.auth.refresh(token);
      this.setCookies(res, tokens);
      return { user };
    } catch (error) {
      this.clearCookies(res);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Clear auth cookies' })
  logout(@Res({ passthrough: true }) res: Response): void {
    this.clearCookies(res);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @NoStoreNoReferrer()
  @ApiOperation({
    summary:
      'Email a password reset link (always the same answer, whether or not the email exists)',
  })
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request): MessageDto {
    // The work happens after the answer is sent, so the response time never tells a known email
    // from an unknown one. Rate limits (3 per email per 15 min, 10 per IP per hour) are silent too.
    void this.passwordReset.forgot(dto.email, req.ip ?? null).catch((error: unknown) => {
      this.logger.error(`Password reset request failed: ${(error as Error).message}`);
    });
    return { message: FORGOT_PASSWORD_MESSAGE };
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('reset-password/validate')
  @NoStoreNoReferrer()
  @ApiOperation({ summary: 'Is this reset link still usable?' })
  async validateResetLink(@Query() query: TokenQueryDto): Promise<ValidTokenDto> {
    return { valid: await this.passwordReset.isValid(query.token) };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @NoStoreNoReferrer()
  @ApiOperation({ summary: 'Set a new password with the emailed token (single use)' })
  async resetPassword(
    @Body() dto: ResetPasswordWithTokenDto,
    @Req() req: Request,
  ): Promise<MessageDto> {
    await this.passwordReset.reset(dto.token, dto.newPassword, req.ip ?? null);
    return { message: 'Your password was changed. Sign in with your new password.' };
  }

  @Post('request-password-change')
  @HttpCode(HttpStatus.OK)
  @NoStoreNoReferrer()
  @ApiOperation({ summary: 'Email a reset link to MY address (no address is accepted)' })
  async requestPasswordChange(
    @CurrentUser() user: AuthUser,
    @Body() _body: RequestPasswordChangeDto,
    @Req() req: Request,
  ): Promise<MessageDto> {
    await this.passwordReset.requestForSelf(user.id, req.ip ?? null);
    return { message: 'A reset link was sent to your email address.' };
  }

  @Get('me')
  @ApiOperation({ summary: 'Current user with role and permissions' })
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }

  @Get('profile')
  @ApiOperation({ summary: 'Extended profile details for the signed-in user' })
  profile(@CurrentUser() user: AuthUser) {
    return this.auth.profile(user.id);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @NoStoreNoReferrer()
  @ApiOperation({ summary: 'Change own password while signed in and refresh current session' })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ user: AuthUser; message: string }> {
    const { tokenVersion } = await this.passwordReset.changePassword(
      user.id,
      dto.currentPassword,
      dto.newPassword,
      req.ip ?? null,
    );
    const [freshUser, tokens] = await Promise.all([
      this.auth.loadActiveUser(user.id, tokenVersion),
      this.auth.issueTokens(user.id, tokenVersion),
    ]);
    this.setCookies(res, tokens);
    return { user: freshUser, message: 'Password updated successfully.' };
  }

  private baseCookie(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get('COOKIE_SECURE', { infer: true }),
      sameSite: 'lax',
    };
  }

  private setCookies(res: Response, tokens: TokenPair): void {
    res.cookie(ACCESS_COOKIE, tokens.accessToken, {
      ...this.baseCookie(),
      path: '/api',
      maxAge: this.config.get('JWT_ACCESS_TTL', { infer: true }) * 1000,
    });
    // Scoped to the auth routes so it is only sent when refreshing.
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      ...this.baseCookie(),
      path: '/api/auth',
      maxAge: this.config.get('JWT_REFRESH_TTL', { infer: true }) * 1000,
    });
    res.cookie(SESSION_COOKIE, '1', {
      ...this.baseCookie(),
      path: '/',
      maxAge: this.config.get('JWT_REFRESH_TTL', { infer: true }) * 1000,
    });
  }

  private clearCookies(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, { ...this.baseCookie(), path: '/api' });
    res.clearCookie(REFRESH_COOKIE, { ...this.baseCookie(), path: '/api/auth' });
    res.clearCookie(SESSION_COOKIE, { ...this.baseCookie(), path: '/' });
  }
}
