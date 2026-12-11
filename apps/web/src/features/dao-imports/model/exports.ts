import { ApiError } from '@chantia/shared';

/** What a read draft exports (docs/29, #574): what was read — never an original file. */
export const DAO_EXPORTS = ['bordereau.csv', 'resume.json'] as const;
export type DaoExport = (typeof DAO_EXPORTS)[number];

/**
 * The file's name, made here, never taken from the answer: the export's own
 * name and the draft's first eight characters — never a name read from a
 * tender file, which could carry anything.
 */
export function exportFileName(draftId: string, which: DaoExport): string {
  const [base, extension] = which.split('.') as [string, string];
  return `${base}-${draftId.slice(0, 8)}.${extension}`;
}

export type ExportFailure = 'notReady' | 'gone' | 'notExportable' | 'failed';

/**
 * Why an export was refused, by its status alone: asked as a file, the
 * answer's body is a blob, not a list of codes. The routes refuse in three
 * ways — 409 not read yet, 404 out of reach or gone, 422 a line the CSV
 * cannot write (`DAO_IMPORT_ERRORS.notExportable`).
 */
export function exportFailure(error: unknown): ExportFailure {
  if (error instanceof ApiError && error.status === 409) {
    return 'notReady';
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'gone';
  }
  if (error instanceof ApiError && error.status === 422) {
    return 'notExportable';
  }
  return 'failed';
}
