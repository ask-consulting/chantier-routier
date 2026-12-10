import { DAO_IMPORT_LIMITS } from '@chantia/shared';

/** What a Word document or a workbook from outside may hold before it is opened (docs/29, the tech lead's first condition). */
export const OFFICE_ARCHIVE_LIMITS = {
  /** Entries its index may list. */
  entries: 10_000,
  /** `word/document.xml`, inflated. */
  documentBytes: 16 * 1024 * 1024,
  /** Relations parts (`.rels`) a package may hold, each read as `[Content_Types].xml` is. */
  relations: 64,
  /** `[Content_Types].xml`, inflated. */
  typesBytes: 256 * 1024,
  /** An entry inflated to more than this many times its size is refused. */
  ratio: 200,
  /** A part of a Word document: about this many characters, cut between paragraphs. */
  partChars: 3000,
  /** Parts at most: as a PDF's pages. */
  parts: DAO_IMPORT_LIMITS.pdfPages,
  /** Pieces a .doc's piece table may list. */
  pieces: 10_000,
  /** A document's text past this is cut: as many as its parts may hold, so a text cut at one bound is cut at the other. */
  totalChars: DAO_IMPORT_LIMITS.pdfPages * 3000,
  maxMs: 60_000,
  heapMb: 128,
  memoryMb: 224,
} as const;

/** A Word document's text, part by part and bounded — or why it was not read. */
export type DocxText = { parts: string[]; truncated: boolean } | { failure: 'unreadableDocx' };

/** A Word 97-2003 document's text, part by part and bounded — or why it was not read. */
export type DocText = { parts: string[]; truncated: boolean } | { failure: 'unreadableDoc' };

export const OFFICE_ARCHIVE_READER = Symbol('OfficeArchiveReader');

/**
 * Opens a Word document or a workbook from outside in a bounded process of its
 * own. Never throws but with `stop`'s reason: an archive that lies, carries
 * macros, or would not end is a failure.
 */
export interface OfficeArchiveReader {
  /** A .docx's text, in parts. */
  documentText(bytes: Buffer, stop?: AbortSignal): Promise<DocxText>;
  /** A .doc's text, in parts, by its piece table. */
  legacyDocumentText(bytes: Buffer, stop?: AbortSignal): Promise<DocText>;
  /** Whether a .xlsx may be opened by the import's reader: an archive whose parts check, without macros. */
  workbookChecked(bytes: Buffer, stop?: AbortSignal): Promise<boolean>;
}
