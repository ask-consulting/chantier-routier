import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * The worksite's activity feed (docs/26): off until the API answers
 * `GET /worksites/:id/activity` (docs/26 §6). Closed, the worksite has no
 * « Activité » tab.
 */
export const ACTIVITY_FEED_READY: boolean = ALL_READY || false;
