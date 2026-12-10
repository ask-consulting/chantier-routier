import { Prisma } from '@prisma/client';

/**
 * The two unique indexes a validation may meet, by name and by what Prisma
 * says of them: the index's name (`meta.target` as a string, or
 * `meta.constraint`), or its columns on its model (`meta.target` as a list —
 * what a partial index gives). Nothing else is read: another index, another
 * model with the same columns, is not theirs.
 */
const INDEXES = [
  { refused: 'requestIdTaken', name: 'uq_dao_imports_organization_id_validate_request_id', model: 'DaoImport', columns: ['organization_id', 'validate_request_id'] },
  { refused: 'codeTaken', name: 'uq_worksites_organization_id_code', model: 'Worksite', columns: ['organization_id', 'code'] },
] as const;

export type ValidationClash = (typeof INDEXES)[number]['refused'];

export function validationClash(error: unknown): ValidationClash | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return null;
  }
  const meta = (error.meta ?? {}) as { target?: unknown; constraint?: unknown; modelName?: unknown };
  const columns = Array.isArray(meta.target) ? meta.target.join(',') : null;
  const named = (index: (typeof INDEXES)[number]) =>
    meta.target === index.name || meta.constraint === index.name || (meta.modelName === index.model && columns === index.columns.join(','));
  return INDEXES.find(named)?.refused ?? null;
}
