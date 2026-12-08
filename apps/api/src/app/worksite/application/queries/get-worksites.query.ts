import { SearchParams } from '@shared/domain/search.types';

export class GetWorksitesQuery {
  constructor(
    public readonly params: SearchParams,
    /** The worksites the caller may read: every one, or these. */
    public readonly visible: 'all' | string[] = 'all',
  ) {}
}
