import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import type { AppEnv } from './config/env.validation';

/** Shared by main.ts and the e2e tests so both run the exact same pipeline. */
export function configureApp(app: INestApplication, options: { swagger: boolean }): void {
  const config = app.get<ConfigService<AppEnv, true>>(ConfigService);

  app.setGlobalPrefix('api');
  // Trust the first proxy hop (e.g. Vercel / Nginx) in production so per-IP throttling and auth
  // audit logs see the client IP from X-Forwarded-For instead of sharing the proxy IP.
  if (config.get('NODE_ENV', { infer: true }) === 'production') {
    const adapter = app.getHttpAdapter();
    if (adapter.getType() === 'express') {
      (adapter.getInstance() as { set: (key: string, value: unknown) => void }).set(
        'trust proxy',
        1,
      );
    }
  }
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: config.get('WEB_ORIGIN', { infer: true }), credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  if (options.swagger) {
    const doc = new DocumentBuilder()
      .setTitle('Leave & WFH Portal API')
      .setDescription(
        'Log in via POST /api/auth/login (sets httpOnly cookies, so "Try it out" works in the browser).',
      )
      .setVersion('0.2.0')
      .addCookieAuth('access_token')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc), {
      swaggerOptions: { withCredentials: true, persistAuthorization: true },
    });
  }
}
