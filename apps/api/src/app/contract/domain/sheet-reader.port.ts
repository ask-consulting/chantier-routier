import type { ImportRow } from './contract-import';
import type { ContractImportFileProblem } from './contract-import.exceptions';

export const SHEET_READER = Symbol('SHEET_READER');

/** A sheet of the workbook, in its order: its rows when it was wanted and read, or why it could not be. */
export interface ImportSheet {
  index: number;
  name: string;
  /** Null when the sheet was not wanted, or could not be read. */
  rows: ImportRow[] | null;
  /** The limit this sheet went past: refuses the file only if it is the one imported. */
  problem: ContractImportFileProblem | null;
}

/**
 * Every sheet of a spreadsheet listed, the `wanted` ones read, each within the
 * import's limits — or the file refused (not one, too large, too slow, too many
 * sheets).
 */
export interface SheetReader {
  read(bytes: Uint8Array, wanted: (sheet: { index: number; name: string }) => boolean): Promise<ImportSheet[]>;
}
