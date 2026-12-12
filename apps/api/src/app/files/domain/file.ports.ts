import type { FileKind, IStoredFile, StorageLevel } from '@chantia/shared';

/** The bytes: put once, read through a signed URL, never listed. */
export const BLOB_STORE = Symbol('BlobStore');

export interface BlobStore {
  /** False when no storage is configured: sending a file must then be refused. */
  readonly available: boolean;
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  /**
   * A URL that reads the file for `ttlSeconds`, without any other credential —
   * shown in the page for a photo or a PDF, downloaded for a spreadsheet.
   */
  signedUrl(key: string, ttlSeconds: number, contentType: string): Promise<string>;
  delete(key: string): Promise<void>;
  /** The bytes, for maintenance run by hand (`images:normalize`) or a reading; null when there is no such object. `signal`: give up. */
  get(key: string, signal?: AbortSignal): Promise<Buffer | null>;
  /**
   * Only for a store whose URLs point back to this API (the local folder): the
   * bytes behind a signed URL, or null when it is forged or expired.
   */
  read?(key: string, expires: number, signature: string): Promise<{ bytes: Buffer; contentType: string } | null>;
}

/** What the API knows of a file. No tenant in any signature: the Prisma layer scopes them. */
export const FILE_REPOSITORY = Symbol('FileRepository');

export interface StoredFileRecord extends IStoredFile {
  storageKey: string;
}

/** In bytes. A draft validated is counted in `files`. */
export interface SpaceUsed {
  files: number;
  drafts: number;
}

export interface FileRepositoryPort {
  /** `uploadedById`: only if that account sent it. */
  findForWorksite(fileId: string, worksiteId: string, kind: string, uploadedById?: string): Promise<IStoredFile | null>;
  create(record: Omit<StoredFileRecord, 'createdAt'> & { organizationId: string; uploadedById: string }): Promise<StoredFileRecord>;
  /** On a live worksite only: a deleted worksite's files are not read any more. */
  findById(id: string): Promise<StoredFileRecord | null>;
  /** The worksite exists in the caller's company, and is not deleted. */
  worksiteIsLive(worksiteId: string): Promise<boolean>;
  /**
   * The bytes of the company's files, its tender drafts left out: what a photo
   * or a receipt is refused on. A draft forgotten at the office never keeps a
   * photo of the site from being sent.
   */
  usedBytes(): Promise<number>;
  /**
   * The files and the tender drafts not validated — once validated, they are
   * files: what `GET /organization/storage` says, and a tender is refused on.
   */
  spaceUsed(): Promise<SpaceUsed>;
  /**
   * Files of a kind a business row must claim, sent before `before` and still
   * claimed by none — oldest first, `limit` at most. Across every company: for
   * the daily purge, which runs outside any request.
   */
  findUnclaimed(kind: ClaimedFileKind, before: Date, limit: number): Promise<{ id: string; storageKey: string }[]>;
  /** Removes the row only if nothing claimed it meanwhile: true when it is gone. */
  deleteIfUnclaimed(id: string, kind: ClaimedFileKind): Promise<boolean>;
}

/**
 * The kinds sent first, then claimed by the business row that needs them — a
 * receipt by its expense. Unclaimed after `UNCLAIMED_FILE_GRACE_DAYS`, they are
 * removed: nobody can reach them, and they still take a company's space.
 */
export const CLAIMED_FILE_KINDS = ['expense_receipt', 'journal_photo', 'control_photo', 'hse_photo'] as const satisfies readonly FileKind[];
export type ClaimedFileKind = (typeof CLAIMED_FILE_KINDS)[number];

/**
 * How long a file waits for its business row, per kind, in days.
 *
 * A receipt: a week — the phone keeps an expense waiting for the network
 * seven days at most, and sends its receipt after the expense was written, so
 * a receipt is never removed while its expense may still arrive.
 *
 * A journal photo: eight days — docs/19, rule 5: kept seven days at least, the
 * note's own week on the phone, and removed after eight. A control's photo
 * the same: a check waits as long on the phone (CONTROL_CHECKED_AT_BACK_DAYS).
 */
export const UNCLAIMED_FILE_GRACE_DAYS: Readonly<Record<ClaimedFileKind, number>> = {
  expense_receipt: 7,
  journal_photo: 8,
  control_photo: 8,
  // A safety report's photo: as long — the phone keeps a report waiting in its queue as a journal note.
  hse_photo: 8,
};

/** Shown in the page — a photo, a PDF — or downloaded: a spreadsheet is never rendered. */
export function dispositionFor(contentType: string): 'inline' | 'attachment' {
  return contentType.startsWith('image/') || contentType === 'application/pdf' ? 'inline' : 'attachment';
}

/**
 * For other modules — a delivery with its photo, a schedule imported from a
 * PDF: that a file sent belongs to the worksite they write about.
 */
export const FILE_STORE = Symbol('FileStore');

export interface FileStore {
  /**
   * The file, if it was sent to that worksite as that kind — a delivery cannot
   * point at a plan. With `uploadedById`: only if that account sent it, so that
   * nobody attaches another's file and then reads it as its author.
   */
  findForWorksite(fileId: string, worksiteId: string, kind: FileKind, uploadedById?: string): Promise<IStoredFile | null>;
  /**
   * A URL that reads the file for a few minutes — for a module that serves it
   * through its own route, once its own permission has been checked. Null
   * unless the file is of that worksite and that kind: a row pointing at the
   * wrong file does not become a way to read it.
   */
  signedLink(fileId: string, worksiteId: string, kind: FileKind): Promise<{ url: string; expiresAt: string } | null>;
  /**
   * For the daily purge: removes the files a business row should have claimed
   * and none did, past their grace — row and bytes. The number removed.
   */
  purgeUnclaimed(): Promise<number>;
  /** The bytes of the company's files and of its tender drafts not validated: what a tender is refused on. */
  spaceUsed(): Promise<SpaceUsed>;
  /** How full the company's files would be with `bytes` more, its tender drafts left out. */
  levelWith(bytes: number): Promise<StorageLevel>;
}
