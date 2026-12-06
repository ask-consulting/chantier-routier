import { applyDecorators, SetMetadata } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IDENTITY_THROTTLER, INVITATION_THROTTLER, IP_THROTTLER, SESSIONS_BUCKET, SESSIONS_THROTTLER } from './throttling.module';

/**
 * Exempt a route from every limiter.
 *
 * The library's `@SkipThrottle()` skips a limiter called `default`, which we do
 * not have — used bare here it silently does nothing. This names both, so an
 * exempted route really is exempt.
 *
 * For routes on a throttled controller that test no credential: reading your own
 * profile, signing out, changing your language.
 */
export const SkipRateLimit = (): MethodDecorator & ClassDecorator =>
  SkipThrottle({ [IP_THROTTLER]: true, [IDENTITY_THROTTLER]: true, [INVITATION_THROTTLER]: true, [SESSIONS_THROTTLER]: true });

/**
 * Ending sessions: counted per account and per route in a bucket of their own
 * (ten a minute, a minute's block), never in the identity bucket that guards
 * switching and changing the password.
 */
export const SessionsRateLimit = (): MethodDecorator =>
  applyDecorators(SetMetadata(SESSIONS_BUCKET, true), SkipThrottle({ [IDENTITY_THROTTLER]: true }));
