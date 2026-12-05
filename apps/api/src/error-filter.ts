import { Catch, HttpException, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import { reportError } from './error-reports.js';

/**
 * Reports an error a route did not expect (one Nest answers with 500) to Sentry, then answers exactly as Nest does
 * without it. An answer a route chose (a refusal, or a 503 such as the status check's) is not an error, and is not
 * reported.
 * Registered only when error reports are on (`SENTRY_DSN`), so without it nothing changes.
 */
@Catch()
export class ReportingExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() === 'http' && !(exception instanceof HttpException)) {
      const request = host.switchToHttp().getRequest<Request>();
      const path = (request.route as { path?: unknown } | undefined)?.path;
      reportError(exception, { where: 'api', ...(typeof path === 'string' ? { route: `${request.method} ${path}` } : {}) });
    }
    super.catch(exception, host);
  }
}
