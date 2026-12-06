import type { ISessionDevice } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

/** « Mes appareils »: the person's live sessions, in every company. Held in the query cache, in memory only. */
export const MY_DEVICES_KEY = ['my-devices'] as const;

export async function fetchDevices(): Promise<ISessionDevice[]> {
  return (await apiClient.get<ISessionDevice[]>('/auth/sessions')).data;
}

/** Ends one session — its access tokens with it, at once. */
export async function signOutDevice(sessionId: string): Promise<void> {
  await apiClient.delete(`/auth/sessions/${encodeURIComponent(sessionId)}`);
}

/** Ends every session of the person but this one. */
export async function signOutOtherDevices(): Promise<void> {
  await apiClient.post('/auth/sessions/revoke-others');
}
