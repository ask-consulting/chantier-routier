import type {
  IAccessProfile,
  ICreateUser,
  IInvitation,
  ISaveAccessProfile,
  IUser,
  IUserAccess,
  IUserAccesses,
  IWorksite,
} from '@chantia/shared';
import { apiFetch, type Paginated } from '@/shared/api/http-client';

export function fetchProfiles(): Promise<IAccessProfile[]> {
  return apiFetch<IAccessProfile[]>('/access-profiles');
}

export function fetchProfile(id: string): Promise<IAccessProfile> {
  return apiFetch<IAccessProfile>(`/access-profiles/${id}`);
}

export function createProfile(data: ISaveAccessProfile): Promise<IAccessProfile> {
  return apiFetch<IAccessProfile>('/access-profiles', { method: 'POST', data });
}

export function updateProfile(id: string, data: ISaveAccessProfile): Promise<IAccessProfile> {
  return apiFetch<IAccessProfile>(`/access-profiles/${id}`, { method: 'PATCH', data });
}

export function deleteProfile(id: string): Promise<void> {
  return apiFetch<void>(`/access-profiles/${id}`, { method: 'DELETE' });
}

export function fetchUserAccesses(): Promise<IUserAccesses[]> {
  return apiFetch<IUserAccesses[]>('/user-accesses');
}

export function setUserAccesses(userId: string, accesses: IUserAccess[]): Promise<void> {
  return apiFetch<void>(`/users/${userId}/accesses`, { method: 'PUT', data: { accesses } });
}

/** Every account, active or not: the list of users shows both. */
export async function fetchUsers(): Promise<IUser[]> {
  return (await apiFetch<Paginated<IUser>>('/users?paginated=false')).items;
}

/** An outside party, invited onto named worksites with an outside profile. The link is shown once. */
export function inviteExternal(payload: ICreateUser): Promise<IInvitation> {
  return apiFetch<IInvitation>('/users', { method: 'POST', data: payload });
}

/**
 * Off: the account is out at its next request, and its sessions are revoked.
 * On: back in, with the accesses it kept. Never one's own — the API refuses it.
 */
export async function setUserActive(userId: string, active: boolean): Promise<void> {
  await apiFetch<IUser>(`/users/${userId}`, { method: 'PATCH', data: { active } });
}

/** The company's worksites, to choose a scope from. */
export async function fetchWorksiteOptions(): Promise<Pick<IWorksite, 'id' | 'name' | 'code'>[]> {
  const page = await apiFetch<Paginated<IWorksite>>('/worksites?paginated=false&sortField=name&sortOrder=asc');
  return page.items.map(({ id, name, code }) => ({ id, name, code }));
}
