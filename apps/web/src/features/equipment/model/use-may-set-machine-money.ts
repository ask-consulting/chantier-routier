import { Permission } from '@chantia/shared';
import { usePermissionEverywhere } from '@/features/auth';

/**
 * A machine's money — how it was acquired, and its prices — is written only
 * with `budget:manage` on every worksite, as the API asks. Without it, the
 * machine is still added and changed; its money is neither shown in the form
 * nor sent.
 */
export function useMaySetMachineMoney(): boolean {
  return usePermissionEverywhere(Permission.BUDGET_MANAGE);
}
