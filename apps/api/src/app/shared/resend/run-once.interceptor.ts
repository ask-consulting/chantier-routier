import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FastifyRequest } from 'fastify';
import { from, lastValueFrom, Observable } from 'rxjs';
import { SEND_ERRORS, SEND_ID_HEADER, SendErrorCode } from '@chantia/shared';
import { AUTH_USER_KEY, AuthenticatedUser } from '../auth/authenticated-user';
import { DomainErrorKind, DomainException } from '../domain/domain.exception';
import { SendMarks, SendOutcome } from './send-marks';

export const RUN_ONCE_KEY = 'resend:runOnce';

/**
 * A creation with no key of its own: sent once and arrived several times
 * (`SEND_ID_HEADER`), it runs once. A creation that has its key needs none.
 *
 * Only on a route where a 4xx means that nothing was written: after one, the
 * next arrival runs.
 */
export const RunOnce = (): MethodDecorator => SetMetadata(RUN_ONCE_KEY, true);

const SAID: Record<SendErrorCode, string> = {
  [SEND_ERRORS.alreadyRecorded]: 'This request was already recorded',
  [SEND_ERRORS.maybeRecorded]: 'This request may already be recorded',
  [SEND_ERRORS.keyReused]: 'This send id was already used for another request',
};

export class SentAgainException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(code: SendErrorCode) {
    super(SAID[code], [{ field: 'request', code, message: SAID[code] }]);
  }
}

const SEND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Runs after the guards: the session, the account and its rights are checked
 * on every arrival, before any mark is read. The header absent or not a
 * UUID: as if this were not here.
 */
@Injectable()
export class RunOnceInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly marks: SendMarks,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (!this.reflector.get<boolean>(RUN_ONCE_KEY, context.getHandler())) {
      return next.handle();
    }
    const request = context.switchToHttp().getRequest<FastifyRequest & { [AUTH_USER_KEY]?: AuthenticatedUser }>();
    const sendId = request.headers[SEND_ID_HEADER];
    const caller = request[AUTH_USER_KEY];
    if (!caller || typeof sendId !== 'string' || !SEND_ID.test(sendId)) {
      return next.handle();
    }
    const arrival = await this.marks.arrive(`${caller.organizationId} ${caller.id}`, sendId.toLowerCase(), contentOf(request));
    if (!arrival.run) {
      throw new SentAgainException(arrival.code);
    }
    // A promise of its own: noted even if the caller is gone.
    return from(this.run(next, arrival.settle));
  }

  private async run(next: CallHandler, settle: (outcome: SendOutcome) => void): Promise<unknown> {
    try {
      const answer: unknown = await lastValueFrom(next.handle(), { defaultValue: undefined });
      settle('recorded');
      return answer;
    } catch (error) {
      settle(refused(error) ? 'refused' : 'unknown');
      throw error;
    }
  }
}

/** A 4xx: nothing was written. Anything else may have failed after the writing. */
function refused(error: unknown): boolean {
  if (error instanceof DomainException) {
    return error.kind !== 'unavailable';
  }
  return error instanceof HttpException && error.getStatus() >= 400 && error.getStatus() < 500;
}

/** The method, the address as asked and the body: the same bytes sent again give the same text. */
function contentOf(request: FastifyRequest): string {
  return JSON.stringify([request.method, request.url, request.body ?? null]);
}
