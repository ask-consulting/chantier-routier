import type { IMaterialConsumption, IRecordConsumption } from '@chantia/shared';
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

/**
 * `consumption:record` on the line's worksite, within `CONSUMPTION_DAYS_BACK`
 * days of its `usedOn` — the API's rule, the web only offering it there. No
 * body; a line cancelled already answers 409 `alreadyCancelled`, taken as done.
 */
export function cancelConsumption(id: string): Promise<void> {
  return apiFetch<void>(`/material-consumptions/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
}

/**
 * Cancelled and replaced in one transaction, under `consumption:record`. The
 * key is the **new** line's `clientId`: sent again after a cut, the same body
 * answers the new line with 200 and records nothing more.
 */
export function replaceConsumption(id: string, data: IRecordConsumption): Promise<IMaterialConsumption> {
  return apiFetch<IMaterialConsumption>(`/material-consumptions/${encodeURIComponent(id)}/replace`, { method: 'POST', data });
}
