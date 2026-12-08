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
   *
   * Not yet: always null until the API reads chapters (docs/28, B1b-2) — the
   * type does not change then, only the value. Always sent by the API;
   * optional in the type for the fixtures written before it (provisional,
   * like `IContractItem.sectionId`).
   */
  sectionKey?: string | null;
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
  /*
   * The five fields below are always sent by the API (docs/28, step 3).
   * Optional in the type only, for the fixtures written before them —
   * provisional, like `IContractItem.sectionId`: required again once the
   * web's fixtures carry them.
   */
  /** Every sheet of the workbook, in its order. */
  sheets?: IContractImportSheet[];
  /** The sheet read: sent back as is to import. */
  sheet?: number;
  /** The columns of the sheet read whose header names a quantity: « Quantité », « Qté Maj », « Lot 2 »… */
  quantityColumns?: IContractImportQuantityColumn[];
  /** The column read: sent back as is to import. */
  quantityColumn?: number;
  /**
   * The chapters, in the order they first appear in the sheet. Not yet:
   * always empty until the API reads chapters (docs/28, B1b-2).
   */
  sections?: IContractImportSection[];
}

/**
 * What an import wrote. A chapter already on the worksite is reused, never
 * changed — its label may have been corrected since (a different one is said
 * among B2's warnings): one with a number by its number; one without by its
 * label, trimmed and compared without case nor accents. A new one goes after
 * those of the worksite, in the sheet's order.
 */
export interface IContractImportResult {
  created: number;
  /** Chapters created, those reused not counted. Not yet: 0 until the API reads chapters (docs/28, B1b-2). */
  sections: number;
}
