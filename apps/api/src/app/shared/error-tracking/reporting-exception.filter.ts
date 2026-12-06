import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import * as Sentry from '@sentry/nestjs';
import type { FastifyRequest } from 'fastify';
import { DomainException } from '../domain/domain.exception';
import { DomainExceptionFilter } from '../presentation/domain-exception.filter';
import { isReportable } from './error-tracking';

/**
 * Every error a request ends on goes through here: a business error to its
 * answer (`DomainExceptionFilter`), anything else to Nest's own handling,
 * unchanged — after the unexpected is reported, with the route as declared
 * (`POST /worksites/:worksiteId/expenses`), never the address with its ids.
 */
@Catch()
export class ReportingExceptionFilter extends BaseExceptionFilter {
  private readonly domain = new DomainExceptionFilter();

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof DomainException) {
      this.domain.catch(exception, host);
      return;
    }
    if (isReportable(exception)) {
      const request = host.switchToHttp().getRequest<FastifyRequest | undefined>();
      const status = exception instanceof HttpException ? exception.getStatus() : 500;
      Sentry.withScope((scope) => {
        if (request?.method) {
          // The request as the event will say it: its method and route as
          // declared, nothing it carried. (The SDK names the transaction by
          // the same route; were it the address, its ids would be masked.)
          const route = request.routeOptions?.url ?? '/';
          scope.setSDKProcessingMetadata({ normalizedRequest: { method: request.method, url: route } });
        }
        scope.setTag('status', status);
        Sentry.captureException(exception);
      });
    }
    super.catch(exception, host);
  }
}
