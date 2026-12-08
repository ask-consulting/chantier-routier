import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** Why a file is refused whole, before any of its lines is looked at. */
export type ContractImportFileProblem =
  | 'noFile'
  | 'notXlsx'
  | 'fileTooLarge'
  | 'unreadable'
  | 'tooLarge'
  | 'tooSlow'
  | 'tooManySheets'
  | 'tooManySections'
  | 'tooManyRows'
  | 'tooManyColumns'
  | 'cellTooLong'
  | 'noHeader'
  | 'empty';

/** The file itself is refused: not a spreadsheet, or past one of the limits. */
export class ContractImportFileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(readonly problem: ContractImportFileProblem) {
    const message = `The file cannot be imported: ${problem}`;
    super(message, [{ field: 'file', code: `contractImport.errors.${problem}`, message }]);
  }
}

/** One line's problem: its row as the sheet numbers it, and the column, if one. */
export interface ContractImportLineProblem {
  row: number;
  field: string | null;
  code: string;
}

/**
 * The import is all or nothing: a single line in error and nothing is
 * written. Each problem is said on its row — `field` reads `12.unit`.
 */
export class ContractImportRejectedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(readonly problems: readonly ContractImportLineProblem[]) {
    const message = `${problems.length} line(s) of the file cannot be imported`;
    super(
      message,
      problems.map((problem) => ({
        field: problem.field ? `${problem.row}.${problem.field}` : String(problem.row),
        code: problem.code,
        message,
      })),
    );
  }
}

/** A choice of the import names no sheet, or no quantity column, of the file: the screen falls back to the proposal. */
export class ContractImportOptionException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(readonly problem: 'sheetUnknown' | 'columnUnknown') {
    const message = `The file has no such ${problem === 'sheetUnknown' ? 'sheet' : 'quantity column'}`;
    const field = problem === 'sheetUnknown' ? 'sheet' : 'quantityColumn';
    super(message, [{ field, code: `contractImport.errors.${problem}`, message }]);
  }
}
