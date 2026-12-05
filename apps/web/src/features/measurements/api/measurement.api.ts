import type { IAdjustMeasurementLine, IMeasurementStatement } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/** The measurement statement endpoints (attachements), and the only place they live. */

export const measurementKeys = {
  all: ['measurements'] as const,
  list: (worksiteId: string) => [...measurementKeys.all, 'list', worksiteId] as const,
  one: (id: string) => [...measurementKeys.all, 'one', id] as const,
};

export function fetchStatements(worksiteId: string): Promise<IMeasurementStatement[]> {
  return apiFetch<IMeasurementStatement[]>(`/worksites/${worksiteId}/measurement-statements`);
}

export function fetchStatement(id: string): Promise<IMeasurementStatement> {
  return apiFetch<IMeasurementStatement>(`/measurement-statements/${id}`);
}

export function createStatement(worksiteId: string, periodEnd: string): Promise<IMeasurementStatement> {
  return apiFetch<IMeasurementStatement>(`/worksites/${worksiteId}/measurement-statements`, { method: 'POST', data: { periodEnd } });
}

export function adjustLine(id: string, contractItemId: string, data: IAdjustMeasurementLine): Promise<IMeasurementStatement> {
  return apiFetch<IMeasurementStatement>(`/measurement-statements/${id}/lines/${contractItemId}`, { method: 'PUT', data });
}

export function resetLine(id: string, contractItemId: string, version: number): Promise<IMeasurementStatement> {
  return apiFetch<IMeasurementStatement>(`/measurement-statements/${id}/lines/${contractItemId}?version=${version}`, { method: 'DELETE' });
}

export function deleteStatement(id: string, version: number): Promise<void> {
  return apiFetch<void>(`/measurement-statements/${id}?version=${version}`, { method: 'DELETE' });
}

/** The changes of status: each names the version read, and some a reason or a signer. */
export type Transition =
  | { kind: 'submit'; version: number }
  | { kind: 'return'; version: number; reason: string }
  | { kind: 'refusal'; version: number; reason: string }
  | { kind: 'signature'; version: number }
  | { kind: 'offline-signature'; version: number; signerName: string; reason: string };

export function transition(id: string, { kind, ...data }: Transition): Promise<IMeasurementStatement> {
  return apiFetch<IMeasurementStatement>(`/measurement-statements/${id}/${kind}`, { method: 'POST', data });
}
