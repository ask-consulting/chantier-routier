/** A photo or a document sent to a worksite. Its content is read through a short-lived URL. */
export interface IStoredFile {
  id: string;
  worksiteId: string;
  /** What it is for: see `FILE_KINDS`. */
  kind: string;
  contentType: string;
  size: number;
  originalName: string;
  createdAt: string;
}

/** A file, and where to read it for the next few minutes. */
export interface IStoredFileLink extends IStoredFile {
  url: string;
  expiresAt: string;
}
