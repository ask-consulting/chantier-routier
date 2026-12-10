import type { IDaoProposalWarning } from '../dao/dao-proposal';
import type { IContractTotals } from './contract-import.interface';
import type { DaoImportFileKind, DaoSourceUnit, IDaoImport } from './dao-import.interface';
import type { IPutWorksiteContract, WorksiteContractFactField } from './worksite-contract.interface';

/**
 * A tender file's draft exported (docs/29): what was read, **never an
 * original**. The PDF, Word and Excel files of a tender are never served —
 * not here, not elsewhere: only the sheet, the text read, this CSV and
 * `resume.json`.
 *
 * - `GET /dao-imports/:id/exports/bordereau.csv` — the schedule, line by line;
 * - `GET /dao-imports/:id/exports/resume.json` — `IDaoResume`.
 *
 * Seen as `GET /dao-imports/:id` sees the draft (`contract:manage` on every
 * worksite, else 404), once `ready` — validated or not; before, 409
 * `DAO_IMPORT_ERRORS.notReady`. Prices and amounts only with `budget:read` on
 * every worksite, as the reading. Sent `Cache-Control: no-store`.
 */

/** The CSV's columns, in order: fixed keys, never translated. */
export const DAO_EXPORT_COLUMNS = ['chapitre', 'numero', 'designation', 'unite', 'quantite'] as const;
/**
 * Added after them with `budget:read`: dinars, three decimals (millimes /
 * 1000). `montant` = quantity × unit price, empty without a price — a lump
 * sum (« F », « Ens ») is its quantity as read, usually 1, times its price.
 */
export const DAO_EXPORT_PRICE_COLUMNS = ['prix_unitaire', 'montant'] as const;

/**
 * As a French Excel opens it with a double click: UTF-8 with its mark, `;`, a
 * decimal comma, CRLF. Numbers without a thousands separator (`1200,5`, never
 * `1 200,5`): one would make Excel read them as text.
 */
export const DAO_EXPORT_CSV = { bom: '\uFEFF', separator: ';', decimal: ',', lineEnd: '\r\n' } as const;

/** What a spreadsheet reads as a formula at a cell's start: such a text cell gets a `'` first. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * A text cell of the CSV: a formula's start neutralized by a `'`, then quoted
 * when it holds the separator, a quote or a line break (quotes doubled).
 * Numbers are the API's own, written with `DAO_EXPORT_CSV.decimal`: never through here.
 */
export function csvTextCell(text: string): string {
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Where a value was read, for a reader of the file alone: the draft file's name with its id, and what `page` counts. */
export interface IDaoResumeSource {
  fileId: string;
  fileName: string;
  page: number | null;
  unit: DaoSourceUnit;
}

export interface IDaoResumeValue<T> {
  value: T;
  source: IDaoResumeSource | null;
}

/** `resume.json`: the sheet read, its counts and its warnings — the schedule is the CSV's. */
export interface IDaoResume {
  format: 'chantia.dao-resume';
  /** Raised only by a change a reader would trip on: a key added is not one. */
  formatVersion: 1;
  draftId: string;
  /** ISO instant of the export. */
  exportedAt: string;
  /** The worksite it made, once validated. */
  worksiteId: IDaoImport['worksiteId'];
  lot: string | null;
  /** Never a storage key, never a link to the file. */
  files: { id: string; name: string; kind: DaoImportFileKind; pages: number | null; truncated: boolean }[];
  facts: { [K in WorksiteContractFactField]?: IDaoResumeValue<NonNullable<IPutWorksiteContract[K]>> };
  sectionCount: number;
  itemCount: number;
  /** In millimes. Absent without `budget:read`; null when not read. */
  amountExclTax?: IDaoResumeValue<number> | null;
  /** In millimes, as `contractTotals` makes them from the lines. Absent without `budget:read`. */
  totals?: IContractTotals;
  /** `daoProposalWarnings`, prices' ones only with `budget:read`. */
  warnings: IDaoProposalWarning[];
}
