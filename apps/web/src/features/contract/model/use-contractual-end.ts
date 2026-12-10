import { contractualEndDateOf, Permission } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { useWorksiteContract } from '../api/contract.queries';

/**
 * The market's last day (docs/28), for another screen to draw — the planning's
 * chart: worked out by shared's `contractualEndDateOf`, never here. `null`
 * without `contract:read` on the worksite (the sheet is then never asked for),
 * without a sheet, without the order to start, or while it is read.
 */
export function useContractualEnd(worksiteId: string): string | null {
  const sees = usePermission(Permission.CONTRACT_READ, worksiteId);
  const sheet = useWorksiteContract(worksiteId, sees).data;
  return sees && sheet ? contractualEndDateOf(sheet.orderToStartDate, sheet.durationDays) : null;
}
