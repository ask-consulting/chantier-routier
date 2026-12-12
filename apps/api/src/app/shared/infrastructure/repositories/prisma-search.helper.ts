import { SearchParams } from '../../domain/search.types';

/**
 * Builds Prisma `where` / `orderBy` from generic SearchParams.
 * `searchableFields` lists the columns a free-text `search` filter matches against.
 * `id` comes last in every order: two rows alike on the sorted field — the
 * same name, the same day — keep their places from one page to the next.
 */
export function buildPrismaSearchQuery(
  params: SearchParams,
  defaultSortField: string,
  options: { searchableFields?: string[]; sortFieldMapping?: Record<string, string> } = {},
): {
  where: Record<string, unknown>;
  orderBy: Record<string, unknown>[];
} {
  const { searchableFields = ['name', 'code'], sortFieldMapping = {} } = options;
  const where: Record<string, unknown> = {};

  if (params.filters) {
    for (const [key, value] of Object.entries(params.filters)) {
      if (value === undefined || value === null || value === '') continue;

      if (key === 'search' && typeof value === 'string') {
        where.OR = searchableFields.map((field) => ({
          [field]: { contains: value, mode: 'insensitive' },
        }));
      } else {
        where[key] = value;
      }
    }
  }

  const sorted = params.sort
    ? { [sortFieldMapping[params.sort.field] ?? params.sort.field]: params.sort.order }
    : { [defaultSortField]: 'asc' };

  return { where, orderBy: [sorted, { id: 'asc' }] };
}
