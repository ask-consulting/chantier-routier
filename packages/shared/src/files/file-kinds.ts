/**
 * What a stored file is for.
 *
 * `files` is neutral storage: a business document — a delivery, a weighbridge
 * ticket, an invoice — is a table of its own, which points at its file and
 * serves it through its own route, under its own permission. Each such PR adds
 * its kind here, not free.
 *
 * `free`: a file that belongs to no business document — a photo of the site, a
 * plan, a report. Those alone are read through `GET /files/:id`, by whoever
 * sees the worksite.
 */
export const FILE_KINDS = {
  site_photo: { free: true },
  plan: { free: true },
  report: { free: true },
} as const satisfies Record<string, { free: boolean }>;

export type FileKind = keyof typeof FILE_KINDS;

export function isFileKind(value: unknown): value is FileKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FILE_KINDS, value);
}

/** Read through `GET /files/:id`: belongs to no business document. */
export function isFreeFileKind(kind: string): boolean {
  return isFileKind(kind) && FILE_KINDS[kind].free;
}
