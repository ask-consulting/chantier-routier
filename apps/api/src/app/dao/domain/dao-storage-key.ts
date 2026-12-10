import type { DaoImportFileKind } from '@chantia/shared';

/**
 * Where a draft's file is kept (docs/29): `org/<organization>/dao/<draft>/<file>.<ext>`.
 * Three ids the server drew, and the extension of the type read from the
 * file's content — never a name the sender chose, which stays in the
 * database only. The draft's id keeps one tender's files together.
 */
export function daoStorageKey(organizationId: string, draftId: string, fileId: string, kind: DaoImportFileKind): string {
  return `org/${organizationId}/dao/${draftId}/${fileId}.${kind}`;
}
