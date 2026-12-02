'use client';

import { useMyWorksites } from '@/features/my-worksites';
import { TeamPage } from '@/features/team';

/**
 * The roll call, on the reader's own worksites. Composed here, in the route:
 * the team feature does not reach into « mes chantiers » (docs/13, rule 2).
 */
export function TeamScreen() {
  const { data, isPending } = useMyWorksites();
  const worksites = (data ?? []).map(({ id, name }) => ({ id, name }));
  return <TeamPage worksites={worksites} worksitesLoading={isPending} />;
}
