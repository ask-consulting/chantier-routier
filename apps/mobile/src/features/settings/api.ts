import type { IChangePassword, IUpdatePreferences, IUser, Locale } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';

/** The account's language, stored by the API: it follows the person from the desktop to the phone. */
export async function updateLocale(locale: Locale): Promise<IUser> {
  const body: IUpdatePreferences = { locale };
  return (await apiClient.patch<IUser>('/auth/preferences', body)).data;
}

/**
 * Changes the password. The API answers nothing and revokes every session of
 * the person, this one included: no session to take, the person signs in again.
 */
export async function changePassword(body: IChangePassword): Promise<void> {
  await apiClient.post('/auth/change-password', body);
}
