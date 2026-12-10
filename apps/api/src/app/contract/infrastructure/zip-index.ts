import { ContractImportFileException } from '../domain/contract-import.exceptions';
import { zipIndex as laidOut, type ZipEntry } from './zip-layout.cjs';

export type { ZipEntry } from './zip-layout.cjs';

const ENTRIES_MAX = 10_000;

/**
 * A workbook's parts, by its central index alone, by the rules of
 * zip-layout.cjs — the same file the bounded reading of a tender's files
 * holds a workbook to: both read the same parts. Any refusal, or a read
 * outside the file, is `unreadable`.
 */
export function zipIndex(b: Buffer): Map<string, ZipEntry> {
  try {
    return laidOut(b, { entries: ENTRIES_MAX });
  } catch {
    throw new ContractImportFileException('unreadable');
  }
}
