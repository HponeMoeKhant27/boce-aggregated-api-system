import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

import {
  AppException,
  AppErrorPayload,
  fallbackErrorForStatus,
  internalErrorPayload,
} from '../errors/app-exception';
import { sanitizeForLog } from '../logging/safe-log';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const isHttpException = exception instanceof HttpException;
    const status = isHttpException ? exception.getStatus() : 500;
    const error = this.resolveError(exception, status);

    if (!isHttpException) {
      this.logger.error(
        `${request.method} ${request.url} failed with ${status}: ${sanitizeForLog(exception)}`,
        exception instanceof Error ? sanitizeForLog(exception.stack) : undefined,
      );
    }

    response.status(status).json({
      statusCode: status,
      path: request.url,
      timestamp: new Date().toISOString(),
      error,
    });
  }

  private resolveError(exception: unknown, status: number): AppErrorPayload {
    if (exception instanceof AppException) {
      return exception.getErrorPayload();
    }

    if (!(exception instanceof HttpException)) {
      return internalErrorPayload();
    }

    const payload = exception.getResponse();
    const fallback = fallbackErrorForStatus(status);
    const details = this.resolveDetails(payload);

    return {
      ...fallback,
      details,
    };
  }

  private resolveDetails(payload: string | object): string[] {
    if (!payload || typeof payload !== 'object' || !('message' in payload)) {
      return [];
    }

    const { message } = payload as { message?: string | string[] };

    if (Array.isArray(message)) {
      return message;
    }

    return typeof message === 'string' ? [message] : [];
  }
}
