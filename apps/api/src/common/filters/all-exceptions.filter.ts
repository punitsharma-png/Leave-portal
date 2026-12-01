import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';

/** Every error leaves the API in this shape. */
export interface ErrorBody {
  statusCode: number;
  error: string;
  message: string;
  /** field-level validation messages, when available */
  details?: string[];
  path: string;
  timestamp: string;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const { statusCode, message, details } = this.describe(exception);
    if (statusCode >= 500) this.logger.error(exception);

    const body: ErrorBody = {
      statusCode,
      error: HttpStatus[statusCode] ?? 'ERROR',
      message,
      ...(details && details.length > 0 ? { details } : {}),
      path: req.url,
      timestamp: new Date().toISOString(),
    };
    res.status(statusCode).json(body);
  }

  private describe(exception: unknown): {
    statusCode: number;
    message: string;
    details?: string[];
  } {
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const response = exception.getResponse();
      if (typeof response === 'string') return { statusCode, message: response };
      const raw = (response as { message?: unknown }).message;
      if (Array.isArray(raw)) {
        const details = raw.filter((m): m is string => typeof m === 'string');
        return { statusCode, message: details[0] ?? 'Validation failed', details };
      }
      const extra = (response as { details?: unknown }).details;
      const details = Array.isArray(extra)
        ? extra.filter((m): m is string => typeof m === 'string')
        : undefined;
      return { statusCode, message: typeof raw === 'string' ? raw : exception.message, details };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        const target = (exception.meta?.target as string[] | undefined)?.join(', ') ?? 'field';
        return {
          statusCode: HttpStatus.CONFLICT,
          message: `A record with this ${target} already exists`,
        };
      }
      if (exception.code === 'P2025') {
        return { statusCode: HttpStatus.NOT_FOUND, message: 'Record not found' };
      }
    }

    return { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Something went wrong' };
  }
}
