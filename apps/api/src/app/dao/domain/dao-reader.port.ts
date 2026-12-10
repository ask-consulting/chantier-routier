import type { DaoImportFailure } from '@chantia/shared';
import type { DaoImportFileRecord } from './dao-import.port';

/** A file of the draft, with its bytes — and its text, bounded: a PDF's page by page, a Word document's part by part (`daoSourceUnit`), none for the Excel. */
export interface DaoReaderFile {
  file: DaoImportFileRecord;
  bytes: Buffer;
  text: string[] | null;
}

/**
 * What a reading gave: an answer to check with `daoProposalOf` — never kept
 * as it came — or why it failed, one of `DAO_IMPORT_FAILURES`.
 */
export type DaoReading = { answer: unknown } | { failure: DaoImportFailure };

export const DAO_READER = Symbol('DaoReader');

/**
 * Reads a tender's PDFs (docs/29): the AI, behind this port. Until a key
 * exists, `UnavailableDaoReader`: a PDF read without an Excel fails as
 * `aiDisabled`.
 */
export interface DaoReader {
  /** `stop`: the reading took longer than it may — give up, nothing is kept. */
  read(files: readonly DaoReaderFile[], stop: AbortSignal): Promise<DaoReading>;
}
