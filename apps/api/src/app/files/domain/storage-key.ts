import type { SniffedType } from '@chantia/shared';

/** The extension of a type read from a file's bytes: never one the sender wrote. */
export const STORED_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
  'image/heic': 'heic',
} as const satisfies Record<SniffedType, string>;

/**
 * Where a worksite's file is kept: `org/<organization>/worksites/<worksite>/<file>.<ext>`.
 * Three ids the server drew or checked, and the extension of the type read
 * from the bytes — the name sent stays in the database only.
 */
export function worksiteStorageKey(organizationId: string, worksiteId: string, fileId: string, type: SniffedType): string {
  return `org/${organizationId}/worksites/${worksiteId}/${fileId}.${STORED_EXTENSIONS[type]}`;
}
