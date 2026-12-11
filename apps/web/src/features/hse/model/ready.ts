import { ALL_READY } from '@/shared/config/readiness';

/**
 * Safety on the worksite (docs/36): off until the back serves the reports and
 * the legal opinion asked for the severity is in (docs/36 §8) — closed in
 * production like the position at the roll call. Closed, nothing of it shows:
 * no menu entry, no page, no request.
 */
export const HSE_READY: boolean = ALL_READY || false;
