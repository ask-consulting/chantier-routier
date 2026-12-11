import { ClientType, type IClient } from '@chantia/shared';

/** The page asked for: twenty names, as the web's list takes them. */
export const CLIENTS_PAGE = 20;

/**
 * A client as the list shows it — its name and kind, nothing else: never its
 * billing address, its legal details nor whatever the API adds one day.
 * Read online only, never kept on the phone.
 */
export interface ClientRow {
  id: string;
  name: string;
  type: ClientType;
}

export interface ClientsPage {
  rows: ClientRow[];
  /** The API's own page and count, as it answers them. */
  page: number;
  more: boolean;
}

export const clientRow = (client: Pick<IClient, 'id' | 'displayName' | 'type'>): ClientRow => ({ id: client.id, name: client.displayName, type: client.type });

/** The query of a page, built by `URLSearchParams`: a search is encoded, never pasted in. */
export function clientsQuery(search: string, page: number): string {
  const params = new URLSearchParams({ page: String(page), limit: String(CLIENTS_PAGE) });
  if (search.trim() !== '') {
    params.set('search', search.trim());
  }
  return params.toString();
}
