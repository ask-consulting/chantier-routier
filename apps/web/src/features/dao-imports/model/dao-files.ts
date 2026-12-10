import { CONTRACT_IMPORT_LIMITS, DAO_IMPORT_LIMITS } from '@chantia/shared';

/**
 * The files of a tender, checked before anything is sent (docs/29): the API
 * checks again, by their content — this only spares sixty megabytes sent to
 * be refused. By the name's extension here: the content is the API's to read.
 *
 * Two places on the screen: the tender's documents — PDF or Word, one at
 * least — and its schedule of prices in Excel, optional and one at most.
 */
export type DaoFileKind = 'pdf' | 'docx' | 'xlsx';
export type DaoZone = 'documents' | 'sheet';

/** The documents' bounds: PDF and Word together (until shared names them so, the PDF's). */
export const DOCUMENT_LIMITS = { files: DAO_IMPORT_LIMITS.pdfFiles, bytes: DAO_IMPORT_LIMITS.pdfBytes } as const;
/** The schedule in Excel: one, read as an import's file is. */
export const SHEET_LIMITS = { files: DAO_IMPORT_LIMITS.xlsxFiles, bytes: CONTRACT_IMPORT_LIMITS.fileBytes } as const;

/** A file's kind by its name; `doc` for an old Word, said apart; `null` for anything else. */
export function kindOf(name: string): DaoFileKind | 'doc' | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) {
    return 'pdf';
  }
  if (lower.endsWith('.docx')) {
    return 'docx';
  }
  if (lower.endsWith('.xlsx')) {
    return 'xlsx';
  }
  return lower.endsWith('.doc') ? 'doc' : null;
}

export const zoneOf = (kind: DaoFileKind): DaoZone => (kind === 'xlsx' ? 'sheet' : 'documents');

/** What became of each file chosen: kept where it belongs — moved there when picked in the other place — or set aside, with why. */
export interface DaoFilesSorted {
  documents: File[];
  sheets: File[];
  moved: { name: string; to: DaoZone }[];
  rejected: { name: string; reason: 'doc' | 'type' }[];
}

export function sortChosen(chosen: readonly File[], zone: DaoZone): DaoFilesSorted {
  const sorted: DaoFilesSorted = { documents: [], sheets: [], moved: [], rejected: [] };
  for (const file of chosen) {
    const kind = kindOf(file.name);
    if (kind === null || kind === 'doc') {
      sorted.rejected.push({ name: file.name, reason: kind === 'doc' ? 'doc' : 'type' });
      continue;
    }
    const to = zoneOf(kind);
    (to === 'documents' ? sorted.documents : sorted.sheets).push(file);
    if (to !== zone) {
      sorted.moved.push({ name: file.name, to });
    }
  }
  return sorted;
}

/** Why the files as they stand cannot be sent: each said in words of its own on the screen. */
export type DaoFilesRefusal = 'noDocument' | 'tooManyDocuments' | 'tooManySheets' | 'tooLarge';

export type DaoFilesCheck = { files: File[] } | { refused: DaoFilesRefusal };

/** The documents first, then the schedule: one draft, as the API takes it. */
export function checkDaoFiles(documents: readonly File[], sheets: readonly File[]): DaoFilesCheck {
  if (documents.length === 0) {
    return { refused: 'noDocument' };
  }
  if (documents.length > DOCUMENT_LIMITS.files) {
    return { refused: 'tooManyDocuments' };
  }
  if (sheets.length > SHEET_LIMITS.files) {
    return { refused: 'tooManySheets' };
  }
  const files = [...documents, ...sheets];
  const over = documents.some((file) => file.size > DOCUMENT_LIMITS.bytes) || sheets.some((file) => file.size > SHEET_LIMITS.bytes);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (over || total > DAO_IMPORT_LIMITS.draftBytes) {
    return { refused: 'tooLarge' };
  }
  return { files };
}

/** Bytes as megabytes, whole: how the limits are said. */
export const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));
