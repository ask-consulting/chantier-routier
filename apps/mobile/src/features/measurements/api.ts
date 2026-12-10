import { ExternalRole, UserKind, type IMeasurementStatement, type IUser } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/http-client';
import { fetchMe } from '@/features/session/api';

/** A refusal's reason, at most: the API's own bound. */
export const REASON_MAX = 2000;

export const measurementKeys = {
  list: (accountId: string, worksiteId: string) => ['measurements', 'list', accountId, worksiteId] as const,
  one: (accountId: string, id: string) => ['measurements', 'one', accountId, id] as const,
  me: (accountId: string) => ['measurements', 'me', accountId] as const,
};

const path = (id: string) => `/measurement-statements/${encodeURIComponent(id)}`;

/**
 * The statements and what they keep: quantities, never a price. Online only,
 * a minute in memory, never on the phone — a statement moves with every
 * signature, and the engineer reads what stands now.
 */
const online = { networkMode: 'online', gcTime: 60_000 } as const;

export function useStatements(accountId: string, worksiteId: string, enabled: boolean) {
  return useQuery({
    queryKey: measurementKeys.list(accountId, worksiteId),
    queryFn: async () => (await apiClient.get<IMeasurementStatement[]>(`/worksites/${encodeURIComponent(worksiteId)}/measurement-statements`)).data,
    ...online,
    enabled,
  });
}

export function useStatement(accountId: string, id: string) {
  return useQuery({ queryKey: measurementKeys.one(accountId, id), queryFn: async () => (await apiClient.get<IMeasurementStatement>(path(id))).data, ...online });
}

/**
 * Whether the account is the client's engineer: the one who signs or refuses.
 * The API decides; this only shows the buttons it would take. Read online,
 * like the statement: nothing more of the person is kept.
 */
export function useIsEngineer(accountId: string): boolean {
  const me = useQuery({ queryKey: measurementKeys.me(accountId), queryFn: fetchMe, ...online });
  return isEngineer(me.data);
}

export const isEngineer = (me: Pick<IUser, 'kind' | 'externalRole'> | undefined): boolean =>
  me?.kind === UserKind.EXTERNAL && me.externalRole === ExternalRole.ENGINEER;

export async function sign(id: string, version: number): Promise<IMeasurementStatement> {
  return (await apiClient.post<IMeasurementStatement>(`${path(id)}/signature`, { version })).data;
}

export async function refuse(id: string, version: number, reason: string): Promise<IMeasurementStatement> {
  return (await apiClient.post<IMeasurementStatement>(`${path(id)}/refusal`, { version, reason })).data;
}
