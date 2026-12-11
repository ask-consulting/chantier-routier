import { ALL_READY } from '@/shared/flags/all-ready';

/**
 * The day log's routes (docs/30) are not served yet: nothing of it is shown
 * until the back's API is on dev. Turned on with it.
 */
export const EQUIPMENT_DAY_READY: boolean = ALL_READY || false;
