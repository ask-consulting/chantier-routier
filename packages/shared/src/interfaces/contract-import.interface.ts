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
  /**
   * The chapter it stands under: one of `IContractImportPreview.sections`'
   * keys. Null for a line before the first heading, in a sheet without a
   * « Chapitre » column: no chapter — the planning proposed puts it in a
   * family, as before.
   */
  sectionKey: string | null;
  /**
   * Its quantity in the column read is 0 (docs/28, B2): shown unticked, « nulle
   * dans ce lot », and imported only with `includeZeroRows`. Always sent by the
   * API once B2 is out; optional in the type until then (provisional).
   */
  zeroQuantity?: boolean;
}

/**
 * The choices an import is read with (docs/28, step 3), in the query of both
 * `…/import/preview` and `…/import` — the file is sent each time, and so are
 * they. Left out: the API proposes. Out of range: 400 `contractImport.errors.
 * sheetUnknown` on `sheet`, `columnUnknown` on `quantityColumn`; the screen
 * falls back to the proposal.
 */
export interface IContractImportOptions {
  /** The sheet, from 0 in the workbook's order. Proposed: the one with the most item rows. */
  sheet?: number;
  /** The quantity column, from 0 (A is 0). Proposed: the rightmost of `quantityColumns`. */
  quantityColumn?: number;
  /**
   * Import the lines whose quantity is 0, at 0 (docs/28, B2). Left out or
   * false: they are skipped — one choice for the whole file, provisional.
   * The same default for the preview and the import: sent back to both as
   * `sheet` and `quantityColumn` are, so that what is seen is what is written.
   */
  includeZeroRows?: boolean;
}

export interface IContractImportSheet {
  index: number;
  name: string;
  /** Rows read as items; null past the first `CONTRACT_IMPORT_LIMITS.countedSheets` — not counted, still chosen. */
  itemRows: number | null;
}

export interface IContractImportQuantityColumn {
  index: number;
  /** As written in the file, untranslated; '' when empty — the screen says « Colonne F » from the index. */
  header: string;
}

/**
 * A chapter: from a heading row (a label, no unit nor quantity, between
 * items), or from a « Chapitre » column. Both in one file merge by key —
 * « A » in the column and a heading « A – Chaussées » are one chapter. Its
 * label: the workbook's « Chapitres » sheet, else the heading's, else the
 * number.
 */
export interface IContractImportSection {
  /** Its number, as items carry it; `row:<n>` for a heading with none. */
  key: string;
  number: string | null;
  label: string;
  /** The heading's row; null when it comes from a column. */
  row: number | null;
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
  /** Every sheet of the workbook, in its order. */
  sheets: IContractImportSheet[];
  /** The sheet read: sent back as is to import. */
  sheet: number;
  /** The columns of the sheet read whose header names a quantity: « Quantité », « Qté Maj », « Lot 2 »… */
  quantityColumns: IContractImportQuantityColumn[];
  /** The column read: sent back as is to import. */
  quantityColumn: number;
  /** The chapters the lines stand under, in the order they first appear in the sheet. */
  sections: IContractImportSection[];
  /*
   * The fields below (docs/28, B2): always sent by the API once B2 is out,
   * optional in the type until then (provisional).
   */
  /** Lines whose quantity is 0: skipped unless `includeZeroRows`. */
  zeroQuantityRows?: number;
  /**
   * What the person should look at, nothing refused: at most
   * `CONTRACT_IMPORT_LIMITS.warnings`, in the sheet's order. No amount in them
   * without `budget:read`.
   */
  warnings?: IContractImportWarning[];
  /** Warnings past the bound, not listed. */
  warningsTruncated?: number;
  /**
   * The totals printed at the bottom of the sheet (« Total HT », « TVA »,
   * « TTC »), in millimes. Absent without `budget:read` on the worksite;
   * null when the sheet prints none.
   */
  printedTotals?: IContractTotals | null;
  /**
   * The totals worked out from the lines to import by `contractTotals`, the
   * VAT from the market sheet's rate. Absent without `budget:read`, or when
   * the file has no price.
   */
  totals?: IContractTotals | null;
}

/** A schedule's totals, in millimes; null where a figure is missing. */
export interface IContractTotals {
  exclTax: number | null;
  vat: number | null;
  inclTax: number | null;
}

/**
 * Something to look at before importing, never a refusal (docs/28, B2). A
 * number twice stays a refusal (`problems`): the schedule cannot hold it.
 */
export interface IContractImportWarning {
  /** Its row as the spreadsheet numbers it, from 1 (as `IContractImportLine.row`); null for the sheet as a whole. */
  row: number | null;
  code: (typeof CONTRACT_IMPORT_WARNINGS)[keyof typeof CONTRACT_IMPORT_WARNINGS];
  /** `totalMismatch`: `printed` and `computed`, in millimes. `sectionLabelDiffers`: `label`, the worksite's. */
  params?: Record<string, string | number>;
}

export const CONTRACT_IMPORT_WARNINGS = {
  /**
   * Under `budget:read` only: the printed total is not the total worked out.
   * Without that right the warning is absent altogether — present without its
   * params, it would still tell a gap in money.
   */
  totalMismatch: 'contractImport.warnings.totalMismatch',
  /** A unit off `CONTRACT_UNITS`: kept as written. */
  unknownUnit: 'contractImport.warnings.unknownUnit',
  /** A chapter of the worksite with this number has another label: the worksite's is kept. */
  sectionLabelDiffers: 'contractImport.warnings.sectionLabelDiffers',
  /** A cell in error (`#REF!`…) on an item's row, out of the columns read. */
  errorCellOutside: 'contractImport.warnings.errorCellOutside',
  /**
   * A row starting « Total », with no unit nor quantity, that is no grand
   * total nor a chapter's subtotal: skipped — it may be an item short of both.
   */
  totalRowSkipped: 'contractImport.warnings.totalRowSkipped',
} as const;

/**
 * What an import wrote. A chapter already on the worksite is reused, never
 * changed — its label may have been corrected since (a different one is said
 * among B2's warnings): one with a number by its number; one without by its
 * label, trimmed and compared without case nor accents. A new one goes after
 * those of the worksite, in the sheet's order.
 */
export interface IContractImportResult {
  created: number;
  /** Chapters created, those reused not counted. */
  sections: number;
}
