import type { ISessionDevice } from '@chantia/shared';
import { apiFetch } from '@/shared/api/http-client';

/**
 * « Mes appareils »: the person's live sessions, in every company. Plain
 * functions; the hooks that cache them are in `devices.queries.ts`.
 */
export function fetchMyDevices(): Promise<ISessionDevice[]> {
  return apiFetch<ISessionDevice[]>('/auth/sessions');
}

/** Ends one session — its access tokens with it, at once. */
export async function signOutDevice(sessionId: string): Promise<void> {
  await apiFetch<void>(`/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
}

/** Ends every session of the person but this one. */
export async function signOutOtherDevices(): Promise<void> {
  await apiFetch<void>('/auth/sessions/revoke-others', { method: 'POST' });
}
