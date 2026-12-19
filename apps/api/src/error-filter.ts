import { Catch, HttpException, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { MESSAGES } from '@nestjs/core/constants.js';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import { reportError } from './error-reports.js';

// Only static route templates have a label. Never copy an incoming URL, query or user-controlled error text.
const operations = new Map([
  ['/api/plan/checkout', 'checkout_start'],
  ['/api/plan', 'plan_status'],
  ['/api/support', 'support_send'],
]);

/**
 * Reports an error a route did not expect (one Nest answers with 500) to Sentry, then answers exactly as Nest does
 * without it. An answer a route chose (a refusal, or a 503 such as the status check's) is not an error, and is not
 * reported.
 * A support reference is generated for every server error even when reporting is off.
 */
@Catch()
export class ReportingExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    const statusCode = exception && typeof exception === 'object' && 'statusCode' in exception ? exception.statusCode : undefined;
    const safeClientStatus = typeof statusCode === 'number' && Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500 && STATUS_CODES[statusCode] ? statusCode : undefined;
    if (host.getType() === 'http' && (!(exception instanceof HttpException) ? !safeClientStatus : exception.getStatus() >= 500)) {
      const reference = randomUUID();
      const http = host.switchToHttp();
      if (!http.getResponse().headersSent) http.getResponse().setHeader('X-Builtiz-Reference', reference);
      const status = exception instanceof HttpException ? exception.getStatus() : 500;
      const method = http.getRequest<Request>().method;
      const path = (http.getRequest<Request>().route as { path?: unknown } | undefined)?.path;
      const operation = typeof path === 'string' ? operations.get(path) : undefined;
      console.error(JSON.stringify({ event: 'api_error', reference, status, operation, method: /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method) ? method : 'OTHER' }));
      if (!(exception instanceof HttpException)) {
        reportError(exception, { where: 'api', ...(typeof path === 'string' ? { route: `${method} ${path}` } : {}) }, reference);
      }
    }
    // Nest logs unexpected exceptions verbatim. Preserve its generic 500 response without logging secrets.
    super.catch(exception instanceof HttpException ? exception : new HttpException(safeClientStatus ? STATUS_CODES[safeClientStatus]! : MESSAGES.UNKNOWN_EXCEPTION_MESSAGE, safeClientStatus ?? 500), host);
  }
}
