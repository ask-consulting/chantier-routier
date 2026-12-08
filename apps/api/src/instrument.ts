import * as Sentry from '@sentry/nestjs';
import { errorTrackingOptions } from './app/shared/error-tracking/error-tracking';

/**
 * Imported first by `main.ts`, as the SDK asks. Without `SENTRY_DSN`, nothing
 * is set up and nothing ever leaves.
 */
const options = errorTrackingOptions(process.env);
if (options) {
  Sentry.init(options);
}
