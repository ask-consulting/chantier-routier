import { DAO_IMPORT_LIMITS } from '@chantia/shared';

/** What a PDF from outside may hold before it is read (docs/29, the tech lead's first condition). */
export const PDF_TEXT_LIMITS = {
  /** Checked before a page is read. */
  pages: DAO_IMPORT_LIMITS.pdfPages,
  /** A page's text past this is cut. */
  pageChars: 20_000,
  /** A file's text past this is cut. */
  totalChars: 2_000_000,
  /** The longest a file's reading may last (provisional): past it, it is stopped. */
  maxMs: 60_000,
  /** The JS heap of the reading's process. */
  heapMb: 128,
  /** All the memory that process may map (`ulimit -d`): its heap, and every stream pdf.js inflates. */
  memoryMb: 224,
} as const;

export type PdfTextFailure = 'tooManyPages' | 'unreadablePdf' | 'encryptedPdf';

/** A PDF's text, page by page and bounded — or why it was not read. */
export type PdfText = { pages: string[]; truncated: boolean } | { failure: PdfTextFailure };

export const PDF_TEXT_READER = Symbol('PdfTextReader');

/**
 * Reads a PDF's text. Never throws, never takes the server down: a file that
 * is not a PDF, truncated, encrypted, too long, or that would not end is one
 * of the failures.
 */
export interface PdfTextReader {
  /** `stop` ends the thread at once and rejects with its reason: the draft's time ran out, nothing is kept. */
  read(bytes: Buffer, stop?: AbortSignal): Promise<PdfText>;
}
