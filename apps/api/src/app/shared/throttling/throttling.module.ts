import { createHash } from 'node:crypto';
import { ExecutionContext, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule, seconds } from '@nestjs/throttler';
import { ThrottlingConfig } from '@config/throttling.config';
import { AUTH_USER_KEY } from '../auth/authenticated-user';
import {
  ThrottledRequest,
  asThrottledRequest,
  resolveClientIp,
  resolveCredentialSubject,
  resolveInvitationSubject,
} from './trackers';

/** Limiter names. Exported so `@SkipRateLimit()` can name both of them. */
export const IP_THROTTLER = 'ip';
export const IDENTITY_THROTTLER = 'identity';
export const INVITATION_THROTTLER = 'invitation';
/**
 * Ending sessions (« Mes appareils »): a bucket per account AND per route, kept
 * apart from the identity bucket — ten revocations in a minute must not block
 * the account's switch or password change for a quarter of an hour. Applies only
 * to the routes marked `@SessionsRateLimit()`.
 */
export const SESSIONS_THROTTLER = 'sessions';
/** Marks a route for `SESSIONS_THROTTLER`. */
export const SESSIONS_BUCKET = 'chantia:sessions-bucket';
const SESSIONS_LIMIT = 10;
const SESSIONS_WINDOW_SECONDS = 60;

/**
 * One bucket per limiter and subject — *not* per route.
 *
 * The library's default key includes the handler name, which would hand out a
 * fresh budget on every endpoint: burn the allowance on `/auth/login`, carry on
 * against `/auth/accept-invitation`. Hashed because these keys hold email
 * addresses and live in a long-lived map.
 */
function bucketKey(_context: ExecutionContext, tracker: string, throttlerName: string): string {
  return createHash('sha256').update(`auth:${throttlerName}:${tracker}`).digest('hex');
}

function requestOf(context: ExecutionContext): ThrottledRequest {
  return context.switchToHttp().getRequest<ThrottledRequest>();
}

/**
 * Rate limiting for the authentication routes.
 *
 * `ThrottlerModule` registers itself globally, so importing this once in
 * `AppModule` is enough for `AuthController` to reach `ThrottlerGuard`. The
 * guard is deliberately *not* an `APP_GUARD`: it applies where credentials are
 * checked and nowhere else, so no business call is refused by a limit written
 * with password guessing in mind.
 *
 * Storage is in-memory, which is correct for one instance and only one: a second
 * replica would double every allowance.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = configService.getOrThrow<ThrottlingConfig>('throttling');
        if (config.bffSecrets.length === 0) {
          // Not an error: the API stands alone in development and in tests.
          new Logger('Throttling').warn(
            'BFF_SHARED_SECRET is not set: calls made by the web server count against its own address',
          );
        }
        return {
          // Names neither the limit that was hit nor whether the account exists:
          // a 429 that answers differently per email is an enumeration oracle.
          errorMessage: 'Too many attempts. Please try again later.',
          throttlers: [
            {
              name: IP_THROTTLER,
              limit: config.ipLimit,
              ttl: seconds(config.ipTtl),
              blockDuration: seconds(config.blockDuration),
              getTracker: (req: Record<string, unknown>): string =>
                resolveClientIp(asThrottledRequest(req), config.trustedProxyHops, config.bffSecrets),
              generateKey: bucketKey,
            },
            {
              name: IDENTITY_THROTTLER,
              limit: config.identityLimit,
              ttl: seconds(config.identityTtl),
              blockDuration: seconds(config.blockDuration),
              // Routes that name nobody — token rotation, invitation preview —
              // opt out rather than pile into a shared bucket.
              skipIf: (context: ExecutionContext): boolean =>
                resolveCredentialSubject(requestOf(context)) === null,
              getTracker: (req: Record<string, unknown>): string =>
                resolveCredentialSubject(asThrottledRequest(req)) ?? '',
              generateKey: bucketKey,
            },
            {
              name: SESSIONS_THROTTLER,
              limit: SESSIONS_LIMIT,
              ttl: seconds(SESSIONS_WINDOW_SECONDS),
              // Short: a person who clicked too fast waits a minute, not fifteen.
              blockDuration: seconds(SESSIONS_WINDOW_SECONDS),
              skipIf: (context: ExecutionContext): boolean =>
                Reflect.getMetadata(SESSIONS_BUCKET, context.getHandler()) !== true || !requestOf(context)[AUTH_USER_KEY],
              getTracker: (req: Record<string, unknown>): string => `user:${asThrottledRequest(req)[AUTH_USER_KEY]?.id ?? ''}`,
              // The route in the key: DELETE and revoke-others each their own.
              generateKey: (context: ExecutionContext, tracker: string, throttlerName: string): string =>
                bucketKey(context, `${context.getClass().name}.${context.getHandler().name}:${tracker}`, throttlerName),
            },
            {
              // An invitation's link, whoever holds it (#126): its preview,
              // its code, its acceptances share one bucket.
              name: INVITATION_THROTTLER,
              limit: config.invitationLimit,
              ttl: seconds(config.invitationTtl),
              blockDuration: seconds(config.blockDuration),
              skipIf: (context: ExecutionContext): boolean => resolveInvitationSubject(requestOf(context)) === null,
              getTracker: (req: Record<string, unknown>): string => resolveInvitationSubject(asThrottledRequest(req)) ?? '',
              generateKey: bucketKey,
            },
          ],
        };
      },
    }),
  ],
})
export class ThrottlingModule {}
