'use client';

import { Permission } from '@chantia/shared';
import { useAccessSettled, usePermission } from '@/features/auth';
import { useForgetContracts } from '@/shared/lib/use-forget-contracts';

/** Beside the guarded screen, not in it: it stays when the right goes, and the screen does not. */
export function ForgetContracts({ worksiteId }: { worksiteId: string }) {
  const settled = useAccessSettled();
  const reads = usePermission(Permission.PURCHASE_READ, worksiteId);
  const seesMoney = usePermission(Permission.BUDGET_READ, worksiteId);
  useForgetContracts({ reads: reads || !settled, seesMoney: seesMoney || !settled });
  return null;
}
