import type { IMaterialConsumption } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

export interface ConsumptionQuery {
  from: string;
  to: string;
  /** One lowest line only; left out, the whole worksite. */
  taskId?: string;
}

/** `worksite:read`: physical quantities, never a price (docs/25 §3). The most recent first, cancelled ones included. */
export function fetchConsumptions(worksiteId: string, query: ConsumptionQuery): Promise<IMaterialConsumption[]> {
  const params = new URLSearchParams({ from: query.from, to: query.to });
  if (query.taskId) {
    params.set('taskId', query.taskId);
  }
  return apiFetch<IMaterialConsumption[]>(`/worksites/${encodeURIComponent(worksiteId)}/material-consumptions?${params.toString()}`);
}
