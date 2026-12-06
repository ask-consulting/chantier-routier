import type { ContractImportColumn } from '../contract/contract-import';

/** One line of the file, as it would become an item of the schedule. */
export interface IContractImportLine {
  /** Its row in the sheet, as the spreadsheet numbers it. */
  row: number;
  number: string;
  label: string;
  unit: string;
  contractQuantity: number;
  /** In the smallest unit. Absent without `budget:read` on the worksite — even the file's. */
  unitPrice?: number;
}

/** What is wrong on one row: its column, when it is one cell. */
export interface IContractImportProblem {
  row: number;
  field: ContractImportColumn | null;
  /** A translation key: `contractImport.errors.…` or `form.errors.…`. */
  code: string;
}

/** What importing the file would do — nothing is written yet. */
export interface IContractImportPreview {
  lines: IContractImportLine[];
  problems: IContractImportProblem[];
  /** The file has prices, and they are left out: the caller does not see the worksite's. */
  pricesIgnored: boolean;
  /** Cells of the number, label or unit whose line breaks or hidden marks were taken out. */
  cleanedCells: number;
}

export interface IContractImportResult {
  created: number;
}
