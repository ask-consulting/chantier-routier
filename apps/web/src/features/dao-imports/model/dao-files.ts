import { CONTRACT_IMPORT_LIMITS, DAO_IMPORT_ERRORS, DAO_IMPORT_LIMITS } from '@chantia/shared';

/**
 * The files chosen, checked before anything is sent (docs/29): the API
 * checks again, by their content — this only spares sixty megabytes sent to
 * be refused. By the name's extension here: the content is the API's to read.
 */
export type DaoFilesCheck = { files: File[] } | { refused: string };

const kindOf = (file: File): 'pdf' | 'xlsx' | null => {
  const name = file.name.toLowerCase();
  return name.endsWith('.pdf') ? 'pdf' : name.endsWith('.xlsx') ? 'xlsx' : null;
};

/** The upload's 400 for no file: the same word before it is sent. Provisional, until the upload's PR adds it to shared. */
export const DAO_NO_FILE = 'daoImport.errors.noFile';

export function checkDaoFiles(chosen: readonly File[]): DaoFilesCheck {
  const files = [...chosen];
  if (files.length === 0) {
    return { refused: DAO_NO_FILE };
  }
  const kinds = files.map(kindOf);
  if (kinds.includes(null)) {
    return { refused: DAO_IMPORT_ERRORS.fileType };
  }
  const pdfs = kinds.filter((kind) => kind === 'pdf').length;
  const sheets = kinds.length - pdfs;
  if (pdfs === 0 || pdfs > DAO_IMPORT_LIMITS.pdfFiles || sheets > DAO_IMPORT_LIMITS.xlsxFiles) {
    return { refused: pdfs === 0 && sheets <= DAO_IMPORT_LIMITS.xlsxFiles ? DAO_NO_FILE : DAO_IMPORT_ERRORS.tooManyFiles };
  }
  const over = files.some((file, index) => file.size > (kinds[index] === 'pdf' ? DAO_IMPORT_LIMITS.pdfBytes : CONTRACT_IMPORT_LIMITS.fileBytes));
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (over || total > DAO_IMPORT_LIMITS.draftBytes) {
    return { refused: DAO_IMPORT_ERRORS.tooLarge };
  }
  return { files };
}
