import type { IEquipmentAssignment } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { siteMachine, type SiteMachine, type SiteMachines } from './model';

/** The API's page, at most. */
export const PAGE = 100;
/** Pages read at most: five hundred assignments on one worksite is already far more than any. */
export const PAGES = 5;

interface Page {
  items: IEquipmentAssignment[];
  total: number;
}

/**
 * The worksite's machines, every page, each reduced to what the phone keeps
 * the moment it arrives: no amount goes further than this function.
 */
export async function fetchSiteMachines(worksiteId: string): Promise<SiteMachines> {
  const machines: SiteMachine[] = [];
  let cut = false;
  for (let page = 1; page <= PAGES; page += 1) {
    const { items, total } = (await apiClient.get<Page>('/equipment-assignments', { params: { worksiteId, page, limit: PAGE } })).data;
    machines.push(...items.map(siteMachine));
    if (page * PAGE >= total || items.length === 0) {
      break;
    }
    cut = page === PAGES;
  }
  return { machines, cut };
}
