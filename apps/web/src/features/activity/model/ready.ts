import { ALL_READY } from '@/shared/config/readiness';

/**
 * The worksite's activity feed on the home page (docs/26): off until the API
 * answers `GET /worksites/:id/activity`. Closed, the home is as before.
 */
export const ACTIVITY_FEED_READY: boolean = ALL_READY || false;
