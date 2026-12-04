import { Permission } from '@chantia/shared';
import { usePermission, usePermissionEverywhere } from '@/features/auth';

/**
 * Writing a machine sends its money too — the acquisition method and the
 * prices — which the API takes only with `budget:manage` on every worksite.
 * The screen offers creating and editing on the same terms.
 */
export function useMayWriteMachines(): boolean {
  const manages = usePermission(Permission.EQUIPMENT_MANAGE);
  const setsMoney = usePermissionEverywhere(Permission.BUDGET_MANAGE);
  return manages && setsMoney;
}
