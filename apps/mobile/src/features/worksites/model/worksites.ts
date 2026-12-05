import type { DemoWorksite, Health } from '@/preview';
import type { Tone } from '@/shared/theme/tokens';

/** « Dans les temps » is the normal state: green stays for what is finished. */
export const HEALTH_TONE: Record<Health, Tone> = { late: 'danger', control: 'signal', ok: 'info' };

export const HEALTH_LABEL: Record<Health, string> = {
  late: 'En retard',
  control: 'À contrôler',
  ok: 'Dans les temps',
};

export type HealthFilter = 'all' | Health;

/** The worksites at risk first: late, then to check, then on time. */
export function sortByRisk(list: readonly DemoWorksite[]): DemoWorksite[] {
  const rank: Record<Health, number> = { late: 0, control: 1, ok: 2 };
  return [...list].sort((a, b) => rank[a.health] - rank[b.health]);
}

export function filterWorksites(list: readonly DemoWorksite[], filter: HealthFilter, search: string): DemoWorksite[] {
  const needle = search.trim().toLocaleLowerCase();
  return list.filter(
    (worksite) =>
      (filter === 'all' || worksite.health === filter) &&
      `${worksite.name} ${worksite.code} ${worksite.client}`.toLocaleLowerCase().includes(needle),
  );
}

/** The phase under way: the first not finished, or the last when all are. */
export function currentPhaseIndex(worksite: Pick<DemoWorksite, 'phases'>): number {
  const index = worksite.phases.findIndex((phase) => phase.progress < 100);
  return index === -1 ? Math.max(0, worksite.phases.length - 1) : index;
}
