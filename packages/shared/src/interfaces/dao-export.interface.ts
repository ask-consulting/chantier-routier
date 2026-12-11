import { DAO_PROPOSAL_WARNINGS, type DaoProposalWarningCode, type IDaoProposalWarning } from '../dao/dao-proposal';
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
 * every worksite, as the reading. Sent `Cache-Control: no-store`. A line the
 * CSV cannot write (`csvNumber` or `csvDinars` throws): 422
 * `DAO_IMPORT_ERRORS.notExportable`, the whole file refused, never cut short.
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

/** What a spreadsheet reads as a formula at a cell's start — the minus sign U+2212 included. */
const FORMULA_START = /^[=+\-@\t\r\n\u2212]/u;
/** What a spreadsheet may skip before it: spaces of any width, zero-width ones, the joiners, the direction marks and isolates, the word joiner, a BOM, a soft hyphen. */
const IGNORED_HEAD = /^[\s\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\u061C\uFEFF\u00AD]+/u;

/**
 * A text cell of the CSV, safe on its own whatever cleaned the text before:
 * a `'` first when the text, or its head as a spreadsheet may read it
 * (NFKC — a full-width `U+FF1D` is `=` — without what it skips), starts a
 * formula; the text written stays the one given. Then quoted when it holds
 * the separator, a quote or a line break (quotes doubled). Numbers are the
 * API's own, written with `DAO_EXPORT_CSV.decimal`: never through here.
 */
export function csvTextCell(text: string): string {
  const head = text.normalize('NFKC').replace(IGNORED_HEAD, '');
  const safe = FORMULA_START.test(text) || FORMULA_START.test(head) ? `'${text}` : text;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * A number as a French spreadsheet reads it: the decimal comma, no thousands
 * separator, never an exponent — `1200.5` is `1200,5`. A number is never a
 * text cell: no formula can start one, and a negative stays a number.
 */
export function csvNumber(value: number): string {
  // NaN or Infinity would be written as a word in a number column: a bug upstream, never a figure.
  if (!Number.isFinite(value)) {
    throw new RangeError('csvNumber: not a finite number');
  }
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }).replace('.', DAO_EXPORT_CSV.decimal);
}

/** Millimes as dinars, three decimals: `1234567` is `1234,567`, `-1500` is `-1,500`. */
export function csvDinars(millimes: number): string {
  // Money is a count of millimes: a fraction, NaN or a value past 2^53 is a bug upstream, never written.
  if (!Number.isSafeInteger(millimes)) {
    throw new RangeError('csvDinars: not a safe integer of millimes');
  }
  const sign = millimes < 0 ? '-' : '';
  const whole = Math.abs(millimes);
  return `${sign}${Math.trunc(whole / 1000)}${DAO_EXPORT_CSV.decimal}${String(whole % 1000).padStart(3, '0')}`;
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

/** `resume.json` as anyone who exports reads it: no amount, never. */
export interface IDaoResumeWithoutPrices {
  format: 'chantia.dao-resume';
  /** Raised only by a change a reader would trip on: a key added is not one. */
  formatVersion: 1;
  /** False: read without `budget:read` on every worksite — no amount, no total, no warning about money. */
  withPrices: false;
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
  /** `daoProposalWarnings`, without those about money unless `withPrices`. */
  warnings: IDaoProposalWarning[];
}

/** With `budget:read` on every worksite: the amounts too, in millimes. */
export interface IDaoResumeWithPrices extends Omit<IDaoResumeWithoutPrices, 'withPrices'> {
  withPrices: true;
  /** Null when not read. */
  amountExclTax: IDaoResumeValue<number> | null;
  /** As `contractTotals` makes them from the lines. */
  totals: IContractTotals;
}

/** `resume.json`: the sheet read, its counts and its warnings — the schedule is the CSV's. Its amounts only `withPrices`. */
export type IDaoResume = IDaoResumeWithPrices | IDaoResumeWithoutPrices;

/** What `resume.json` keeps without `budget:read`: a field added later is sorted here, or nothing compiles. */
export const DAO_RESUME_SHOWN_WITHOUT_BUDGET = ['format', 'formatVersion', 'draftId', 'exportedAt', 'worksiteId', 'lot', 'files', 'facts', 'sectionCount', 'itemCount', 'warnings'] as const;
/** What it hides — with the list above, every field. */
type ResumeHidden = 'withPrices' | 'amountExclTax' | 'totals';
type ResumeSorted = Exclude<keyof IDaoResumeWithPrices, (typeof DAO_RESUME_SHOWN_WITHOUT_BUDGET)[number] | ResumeHidden> extends never ? true : false;
const EVERY_RESUME_FIELD_SORTED: ResumeSorted = true;
void EVERY_RESUME_FIELD_SORTED;

/** The warnings that tell of money: `daoProposalWarnings` gives them `withPrices` only. */
export const DAO_MONEY_WARNINGS: readonly DaoProposalWarningCode[] = [DAO_PROPOSAL_WARNINGS.totalMismatch, DAO_PROPOSAL_WARNINGS.amountMismatch, DAO_PROPOSAL_WARNINGS.missingPrice];

/** `resume.json` without `budget:read`, field by field: the amounts and the warnings about money left out, whatever it was given. */
export function daoResumeWithoutAmounts(resume: IDaoResume): IDaoResumeWithoutPrices {
  const kept = Object.fromEntries(DAO_RESUME_SHOWN_WITHOUT_BUDGET.map((key) => [key, resume[key]])) as Pick<IDaoResumeWithoutPrices, (typeof DAO_RESUME_SHOWN_WITHOUT_BUDGET)[number]>;
  return { ...kept, withPrices: false, warnings: resume.warnings.filter((warning) => !DAO_MONEY_WARNINGS.includes(warning.code)) };
}
