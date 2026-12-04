import type { IStoredFile } from '@chantia/shared';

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

export interface FileRepositoryPort {
  create(record: Omit<StoredFileRecord, 'createdAt'> & { organizationId: string; uploadedById: string }): Promise<StoredFileRecord>;
  /** On a live worksite only: a deleted worksite's files are not read any more. */
  findById(id: string): Promise<StoredFileRecord | null>;
  /** The worksite exists in the caller's company, and is not deleted. */
  worksiteIsLive(worksiteId: string): Promise<boolean>;
  /** What the caller's company keeps, in bytes. */
  usedBytes(): Promise<number>;
}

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
  findForWorksite(fileId: string, worksiteId: string): Promise<IStoredFile | null>;
}
