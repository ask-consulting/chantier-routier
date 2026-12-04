import type { ImportRow } from './contract-import';

export const SHEET_READER = Symbol('SHEET_READER');

/** The rows of a spreadsheet's first sheet, within the import's limits — or the file refused. */
export interface SheetReader {
  read(bytes: Uint8Array): Promise<ImportRow[]>;
}
