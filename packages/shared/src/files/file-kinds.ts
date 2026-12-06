import { Permission } from '../enums/permission.enums';

/**
 * What a stored file is for.
 *
 * `files` is neutral storage: a business document — a delivery, a weighbridge
 * ticket, an invoice — is a table of its own, which points at its file and
 * serves it through its own route, under its own permission. Each such PR adds
 * its kind here, not free.
 *
 * `upload`: what sending one needs on the worksite, besides `file:upload`.
 *
 * `free`: a file that belongs to no business document — a photo of the site, a
 * plan, a report. Those alone are read through `GET /files/:id`, by whoever
 * sees the worksite.
 */
export const FILE_KINDS = {
  site_photo: { free: true, upload: [] },
  // A worksite's plan (a drawing) is the worksite's: sending one is managing
  // it. Not `plan:manage`, which is the company's library of reference plans.
  plan: { free: true, upload: [Permission.WORKSITE_MANAGE] },
  report: { free: true, upload: [] },
  // The supplier's delivery note: read through its delivery, sent by whoever receives.
  delivery_note: { free: false, upload: [Permission.DELIVERY_RECORD] },
  // The receipt of an expense: read through its expense, sent by whoever records expenses.
  expense_receipt: { free: false, upload: [Permission.EXPENSE_RECORD] },
} as const satisfies Record<string, { free: boolean; upload: readonly Permission[] }>;

export type FileKind = keyof typeof FILE_KINDS;

export function isFileKind(value: unknown): value is FileKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FILE_KINDS, value);
}

/** What sending a file of this kind needs on its worksite, besides `file:upload`. */
export function uploadPermissionsOf(kind: FileKind): readonly Permission[] {
  return FILE_KINDS[kind].upload;
}

/** Read through `GET /files/:id`: belongs to no business document. */
export function isFreeFileKind(kind: string): boolean {
  return isFileKind(kind) && FILE_KINDS[kind].free;
}
