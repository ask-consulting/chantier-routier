import type { IEquipmentLogPeriod } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** `worksite:read`: the logs of the worksite's machines, both days included. Never an amount. */
export function fetchEquipmentLogs(worksiteId: string, from: string, to: string): Promise<IEquipmentLogPeriod> {
  return apiFetch<IEquipmentLogPeriod>(`/worksites/${encodeURIComponent(worksiteId)}/equipment-logs?${new URLSearchParams({ from, to })}`);
}
