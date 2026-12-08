import type { IMyWorksite, WorksiteHealth } from '@chantia/shared';
import type { Tone } from '@/shared/theme/tokens';

/** « Dans les temps » is the normal state: green stays for what is finished. */
export const HEALTH_TONE: Record<WorksiteHealth, Tone> = { late: 'danger', control: 'signal', ok: 'info' };

export type HealthFilter = 'all' | WorksiteHealth;

/** The worksites at risk first: late, then to check, then on time — in the API's order otherwise. */
export function sortByRisk(list: readonly IMyWorksite[]): IMyWorksite[] {
  const rank: Record<WorksiteHealth, number> = { late: 0, control: 1, ok: 2 };
  return [...list].sort((a, b) => rank[a.health] - rank[b.health]);
}

export function filterWorksites(list: readonly IMyWorksite[], filter: HealthFilter, search: string): IMyWorksite[] {
  const needle = search.trim().toLocaleLowerCase();
  return list.filter(
    (worksite) =>
      (filter === 'all' || worksite.health === filter) &&
      `${worksite.name} ${worksite.code} ${worksite.client ?? ''}`.toLocaleLowerCase().includes(needle),
  );
}

/** The phase under way: the first not finished, or the last when all are. */
export function currentPhaseIndex(worksite: Pick<IMyWorksite, 'phases'>): number {
  const index = worksite.phases.findIndex((phase) => phase.progress < 100);
  return index === -1 ? Math.max(0, worksite.phases.length - 1) : index;
}

