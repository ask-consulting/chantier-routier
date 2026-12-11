import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * Why a worker is absent, under « Absent » (docs/21): off until the API takes
 * `absence` on the roll call's PUT, with its migration. Closed, a tap is sent
 * exactly as before — no `absence`, nothing shown.
 */
export const ABSENCE_KIND_READY: boolean = ALL_READY || false;
