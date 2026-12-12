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
  // A photo of a note of the site journal: read through its day's page, sent by whoever writes the journal.
  journal_photo: { free: false, upload: [Permission.JOURNAL_WRITE] },
  // A photo of a task's control: read through its check, sent by whoever records progress.
  control_photo: { free: false, upload: [Permission.PROGRESS_RECORD] },
  // A photo of a safety report or of a talk's signed sheet (docs/36): read under `hse:read` alone — it may show an injury.
  hse_photo: { free: false, upload: [Permission.HSE_REPORT] },
  // A document of the tender file a worksite was made from (docs/29): attached
  // by its validation alone, never sent through `/files`, never served by it.
  dao_document: { free: false, upload: [] },
} as const satisfies Record<string, { free: boolean; upload: readonly Permission[] }>;

export type FileKind = keyof typeof FILE_KINDS;

export function isFileKind(value: unknown): value is FileKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FILE_KINDS, value);
}

/** What sending a file of this kind needs on its worksite, besides `file:upload`. */
export function uploadPermissionsOf(kind: FileKind): readonly Permission[] {
  return FILE_KINDS[kind].upload;
}

/** Kept only by the validation of a tender file, never sent through `POST /files`. */
const ATTACHED_ONLY_FILE_KINDS: ReadonlySet<FileKind> = new Set(['dao_document']);

/**
 * Known, not taken yet by `POST /files`: no business row claims them so far,
 * and the daily purge only removes the kinds the API claims — sent now, such
 * a file would stay for good. Empty since `hse_photo` is claimed by a safety
 * report and purged unclaimed (HSE-3); a kind added before its claim goes here.
 */
const NOT_YET_CLAIMED_FILE_KINDS: ReadonlySet<FileKind> = new Set<FileKind>([]);

/** Whether `POST /files` takes this kind at all: never a kind only a validation attaches, nor one nothing claims yet. */
export function isUploadableFileKind(kind: FileKind): boolean {
  return !ATTACHED_ONLY_FILE_KINDS.has(kind) && !NOT_YET_CLAIMED_FILE_KINDS.has(kind);
}

/** Read through `GET /files/:id`: belongs to no business document. */
export function isFreeFileKind(kind: string): boolean {
  return isFileKind(kind) && FILE_KINDS[kind].free;
}

/** Kinds that are photos and nothing else: a PDF or a spreadsheet sent as one is refused (415). */
const IMAGE_ONLY_FILE_KINDS: ReadonlySet<FileKind> = new Set(['journal_photo', 'control_photo', 'hse_photo']);

/** Whether a file of that type may be kept as that kind. */
export function fileKindAccepts(kind: FileKind, contentType: string): boolean {
  return !IMAGE_ONLY_FILE_KINDS.has(kind) || contentType.startsWith('image/');
}
