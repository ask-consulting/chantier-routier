import type { Permission } from '@chantia/shared';

/**
 * The day log's routes (docs/30) are not served yet: nothing of it is shown
 * until the back's API is on dev. Turned on with it.
 */
export const EQUIPMENT_DAY_READY = false;

/**
 * `equipment:log`, the right to log a machine's day on a worksite (docs/30
 * §4) — not in shared's `Permission` yet: it comes with its web label, in the
 * front's PR. Replaced by `Permission.EQUIPMENT_LOG` then.
 */
export const EQUIPMENT_LOG = 'equipment:log' as Permission;
