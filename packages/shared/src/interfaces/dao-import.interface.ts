import type { StorageLevel } from '../files/storage-usage';
import type { IContractTotals } from './contract-import.interface';
import type { IPutWorksiteContract, WorksiteContractFactField } from './worksite-contract.interface';

/**
 * A tender file read into a draft (docs/28 step 6, docs/29): one draft per
 * upload, read in the background, then corrected and validated by a person —
 * nothing is written to a worksite before.
 *
 * - `POST /dao-imports` (multipart: 1 to `documentFiles` documents, PDF or
 *   Word `.docx`, at most `xlsxFiles` `.xlsx`; `contract:manage` and
 *   `worksite:manage` on every worksite): 201, the draft `reading`. Refused
 *   at once, 400 with `DAO_IMPORT_ERRORS` — a file of another type (by its
 *   content, never its name: an old binary `.doc`, a zip named `.docx`, an
 *   archive both workbook and document), too many files, a file or the whole
 *   over its bytes, no document (`noFile`: a .xlsx never comes alone, the
 *   market sheet is read in a document). A text field sent along is
 *   `fileType`: not a file the draft takes.
 * - `GET /dao-imports`: the drafts the caller may see — their own, and every
 *   draft with `contract:manage` on every worksite. Without it, never a 403:
 *   their own only, perhaps none. Summaries, `IDaoImportSummary`: never a
 *   proposal, which may hold thousands of lines.
 * - `GET /dao-imports/:id`: one draft; 404 out of reach. The screen reads it
 *   again while it is `reading` — only while the tab shows.
 * - `POST /dao-imports/:id/read` (« Relire »): a `failed` draft back to
 *   `reading`, its attempts from 0. 409 `daoImport.errors.notFailed`
 *   otherwise.
 * - `DELETE /dao-imports/:id` (`contract:manage` and `worksite:manage` on
 *   every worksite): 204, the draft, its files and its corrected proposal gone
 *   for good. Only a `ready` or `failed` one: 409
 *   `daoImport.errors.notReady` while it is `reading`,
 *   `daoImport.errors.alreadyValidated` once it made its worksite, which keeps
 *   its files. 404 out of reach, unknown — or deleted already: sent twice, the
 *   second says 404, and the screen reads it as done.
 *
 * What is found only while reading ends the draft `failed`, with a
 * `DAO_IMPORT_FAILURES` key: a PDF past its pages is `tooManyPages`, never
 * the upload's `tooLarge`.
 */
export const DAO_IMPORT_STATUSES = ['reading', 'ready', 'failed'] as const;
export type DaoImportStatus = (typeof DAO_IMPORT_STATUSES)[number];

/** A file a draft takes: documents — PDF, Word (.docx, or 97-2003 .doc) — and one schedule of prices. */
export type DaoImportFileKind = 'pdf' | 'docx' | 'doc' | 'xlsx';

/** A Word document's type: an archive holding `word/document.xml`. */
export const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A Word 97-2003 document's type: a Compound File holding a `WordDocument` stream. */
export const DOC_CONTENT_TYPE = 'application/msword';

const DOCUMENT_BYTES = 22 * 1024 * 1024;

export const DAO_IMPORT_LIMITS = {
  /** Documents, PDF and Word together. */
  documentFiles: 5,
  /** @deprecated `documentFiles`: until the screen reads it. */
  pdfFiles: 5,
  xlsxFiles: 1,
  /** A document, PDF or Word, as sent: once in base64, it fits the provider's 32 MB a request. */
  documentBytes: DOCUMENT_BYTES,
  /** @deprecated `documentBytes`: until the screen reads it. */
  pdfBytes: DOCUMENT_BYTES,
  /** A PDF's pages: the provider's bound. Counted before anything is read. */
  pdfPages: 600,
  /** Every file of a draft together. */
  draftBytes: 60 * 1024 * 1024,
  /** Every draft of a company not validated yet, together: past it, one goes before another comes (provisional). */
  companyDraftsBytes: 200 * 1024 * 1024,
  /** A file's name as shown, once cleaned. */
  originalName: 255,
  /** The tender's lots a draft lists. */
  lots: 50,
  /** Reads of one draft before it is `failed`. */
  attempts: 3,
  /** « Relire » on one draft, at most (provisional). */
  readAgains: 3,
  /**
   * Each 30 s the server spends waiting on an upload's body must bring 256 KiB
   * — about 70 kbit/s — else it is cut: a body sent drop by drop (provisional).
   */
  uploadIdleMs: 30_000,
  uploadIdleMinBytes: 256 * 1024,
  /** The longest an upload may last: 60 MiB at about 0.55 Mbit/s on average. */
  uploadMaxMs: 15 * 60_000,
} as const;

/** 400 at the upload: `field` is `files`. */
export const DAO_IMPORT_ERRORS = {
  noFile: 'daoImport.errors.noFile',
  fileType: 'daoImport.errors.fileType',
  tooManyFiles: 'daoImport.errors.tooManyFiles',
  busy: 'daoImport.errors.busy', // 429: another upload of the company, or two in all, under way
  tooLarge: 'daoImport.errors.tooLarge',
  /** 409 at the upload, field `files`: the company's drafts take all `companyDraftsBytes` gives them — one is deleted or validated first. */
  draftsFull: 'daoImport.errors.draftsFull',
  /** 409 on `…/read`: only a failed draft is read again. */
  notFailed: 'daoImport.errors.notFailed',
  /** 409 on `…/read`: read again `DAO_IMPORT_LIMITS.readAgains` times already. */
  readAgainSpent: 'daoImport.errors.readAgainSpent',
  /** 400 on `PUT …/proposal`: another number of items or of chapters — a line is never added nor taken out, its position is its identity. */
  linesChanged: 'daoImport.errors.linesChanged',
  /** 409 on `PUT …/proposal` and `…/validate`: the draft is not `ready`. On `DELETE`: it is being read. */
  notReady: 'daoImport.errors.notReady',
  /** 409 on `PUT …/proposal`, `…/validate` and `DELETE`: the draft made its worksite already. */
  alreadyValidated: 'daoImport.errors.alreadyValidated',
  /** 409 on `…/validate`, field `items`: a line number twice (`duplicateItemNumbers`), `params: { indexes }`, the lines' positions. */
  duplicateNumber: 'daoImport.errors.duplicateNumber',
  /** 403 on `…/validate`, field `proposal`: the proposal holds prices, and the caller lacks `budget:read` on a worksite — a contract is never made with amounts unseen. */
  pricesNeedBudget: 'daoImport.errors.pricesNeedBudget',
  /** 409 on `…/validate`, field `requestId`: the key already validated with another body. */
  requestIdTaken: 'daoImport.errors.requestIdTaken',
  /**
   * 422 on `…/exports/bordereau.csv`, field `items`, `params: { indexes }` —
   * the lines' positions: a quantity that is not a finite number, or an amount
   * past the safe integers of millimes (`csvNumber`, `csvDinars`). Never a
   * 500, never a file cut short. A status of its own: the file is asked as a
   * blob, and the screen tells the refusals apart by status alone — 409 is
   * already « not read yet ».
   */
  notExportable: 'daoImport.errors.notExportable',
} as const;

/** Why a draft is `failed`: a key, never the provider's words. */
export const DAO_IMPORT_FAILURES = {
  tooManyPages: 'daoImport.failures.tooManyPages',
  unreadablePdf: 'daoImport.failures.unreadablePdf',
  /** A Word document whose text cannot be read (with the extraction, PR 4). */
  unreadableDocx: 'daoImport.failures.unreadableDocx',
  /** A Word 97-2003 document whose text cannot be read. */
  unreadableDoc: 'daoImport.failures.unreadableDoc',
  encryptedPdf: 'daoImport.failures.encryptedPdf',
  /** A PDF with no text to read, as a scan: its pages are images (docs/29). Not read by the AI yet. */
  scannedPdf: 'daoImport.failures.scannedPdf',
  unreadableXlsx: 'daoImport.failures.unreadableXlsx',
  costCap: 'daoImport.failures.costCap',
  aiDisabled: 'daoImport.failures.aiDisabled',
  providerError: 'daoImport.failures.providerError',
  invalidAnswer: 'daoImport.failures.invalidAnswer',
} as const;
export type DaoImportFailure = (typeof DAO_IMPORT_FAILURES)[keyof typeof DAO_IMPORT_FAILURES];

export interface IDaoImportFile {
  id: string;
  kind: DaoImportFileKind;
  /** Cleaned (`cleanImportedText`) and bounded by `originalName`. */
  originalName: string;
  size: number;
  /** A PDF's pages, once counted; null before, and for the Excel. */
  pages: number | null;
  /**
   * Its text cut at a bound when it was read — some lines may be missing: the
   * screen says so. Always sent.
   */
  truncated: boolean;
}

export interface IDaoImport {
  id: string;
  status: DaoImportStatus;
  /** A `DAO_IMPORT_FAILURES` key when `failed`, else null. */
  failure: DaoImportFailure | null;
  /** Reads started so far; may be left out. */
  attempts?: number;
  files: IDaoImportFile[];
  createdAt: string;
  createdBy: { id: string | null; name: string };
  /** The lot chosen, when the tender has several. */
  lot: string | null;
  /** What was read, once `ready`; null before. */
  proposal: IDaoProposal | null;
  /** Once validated: the worksite it made. */
  worksiteId: string | null;
  validatedAt: string | null;
  /**
   * Raised by each change of the proposal: sent back with the next one,
   * another in between is `form.errors.stale` (409). Always sent from PR 6a;
   * the screen makes it required with its fixtures.
   */
  version?: number;
  /**
   * How full the company's files will be once this draft is validated — its
   * own files are theirs from then on, and a photo may be refused. A level
   * alone, never bytes; the other drafts are left out. Nothing is refused for
   * it: said before « Valider ». Null unless `ready` and not validated yet;
   * missing from an API that does not say it.
   */
  storageAfter?: StorageLevel | null;
}

/** A draft in the list: what `IDaoImport` holds but its proposal and what its validation would fill. */
export type IDaoImportSummary = Omit<IDaoImport, 'proposal' | 'storageAfter'> & {
  /** The lines proposed, once `ready`; null before. */
  itemCount: number | null;
};

/** Where a value was read: a file of the draft and its page in that file, from 1. */
export interface IDaoSource {
  fileId: string;
  /**
   * Where in that file, by `daoSourceUnit` of its kind: a PDF's page, a Word
   * document's part (about 3 000 characters, cut between paragraphs), from 1;
   * null for the Excel — the file alone is said.
   */
  page: number | null;
}

export type DaoSourceUnit = 'page' | 'part' | 'none';

/** What a source's `page` counts in a file of this kind: one rule for the reading, the screen and the AI. */
export function daoSourceUnit(kind: DaoImportFileKind): DaoSourceUnit {
  return kind === 'pdf' ? 'page' : kind === 'xlsx' ? 'none' : 'part';
}

/** A draft's file kind by the type it is kept under: the same types as the upload gives them. */
const DAO_KIND_OF_TYPE: Readonly<Record<string, DaoImportFileKind>> = {
  'application/pdf': 'pdf',
  [DOCX_CONTENT_TYPE]: 'docx',
  [DOC_CONTENT_TYPE]: 'doc',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

/**
 * What a source on a kept file counts, by that file's type, through
 * `daoSourceUnit` — one rule. Null when a source there means nothing: an
 * Excel (`none`), or a type no tender file has; such a source is not shown.
 */
export function daoSourceUnitOf(contentType: string): Exclude<DaoSourceUnit, 'none'> | null {
  const kind = Object.prototype.hasOwnProperty.call(DAO_KIND_OF_TYPE, contentType) ? DAO_KIND_OF_TYPE[contentType]! : null;
  const unit = kind === null ? 'none' : daoSourceUnit(kind);
  return unit === 'none' ? null : unit;
}

/** A value read, and where — null when the reading did not say. */
export interface IDaoProposedValue<T> {
  value: T;
  source: IDaoSource | null;
}

/** The market sheet's facts read: a fact not found is left out. */
export type DaoProposalFacts = {
  [K in WorksiteContractFactField]?: IDaoProposedValue<NonNullable<IPutWorksiteContract[K]>>;
};

export interface IDaoProposedSection {
  /** As `normalizeItemNumber` writes it. */
  number: string;
  label: string;
  source: IDaoSource | null;
}

export interface IDaoProposedItem {
  /** The number of its chapter, one of `sections`; null outside any. */
  section: string | null;
  number: string;
  label: string;
  unit: string;
  contractQuantity: number;
  /**
   * In millimes. Absent without `budget:read` on every worksite; null when
   * the tender gives none — as the import's preview.
   */
  unitPrice?: number | null;
  source: IDaoSource | null;
}

/**
 * What a draft proposes, checked by `daoProposalOf` before it is kept: never
 * the AI's answer as it came. Amounts — `amountExclTax`, `unitPrice`,
 * `printedTotals` — are absent without `budget:read`, null when not found.
 */
export interface IDaoProposal {
  /** The lots the tender names; empty when it has one. */
  lots: string[];
  facts: DaoProposalFacts;
  amountExclTax?: IDaoProposedValue<number> | null;
  sections: IDaoProposedSection[];
  items: IDaoProposedItem[];
  /** The totals the tender prints, to compare with `contractTotals`. */
  printedTotals?: { [K in keyof IContractTotals]: IDaoProposedValue<number> | null };
}

/**
 * `PUT /dao-imports/:id/proposal` (screen 2), on a `ready` draft: the whole
 * proposal corrected, checked again by `daoProposalOf`. The same number of
 * chapters and items, each at its position — numbers and labels may change, a
 * wrong line goes to quantity 0. Without `budget:read` on every worksite,
 * `amountExclTax` and `unitPrice` are ignored and the prices kept are taken
 * back by position. `lots` and `printedTotals` are the reading's, never sent.
 * Answers the `IDaoImport`, its `version` raised.
 */
export interface IPutDaoProposal {
  /** The `IDaoImport.version` read. */
  version: number;
  facts: DaoProposalFacts;
  amountExclTax?: IDaoProposedValue<number> | null;
  sections: IDaoProposedSection[];
  items: IDaoProposedItem[];
}

/**
 * `POST /dao-imports/:id/validate`: makes the worksite and its contract from
 * the proposal kept, in one transaction (docs/29), under `contract:manage`
 * and `worksite:manage` on every worksite. Idempotent by `requestId`, a key
 * of the company's own: sent again after a cut with the same body, 200 and
 * the same worksite. When several 409 apply, `notReady` and
 * `alreadyValidated` come first: a draft validated says so, never « code taken ».
 * The planning is not made here: the screen goes on to screen 3
 * (`GET /worksites/:id/plan/proposal`).
 */
export interface IValidateDaoImport {
  /** UUID v4, drawn by the screen once per validation. */
  requestId: string;
  /** The `IDaoImport.version` read. */
  version: number;
  worksiteName: string;
  /**
   * The worksite's code, as `ICreateWorksite.code`: plain text, 50 at most,
   * not empty once cleaned — the screen proposes the tender's number. Taken by
   * a current worksite: 409, field `worksiteCode`, `form.errors.worksiteCodeTaken`.
   */
  worksiteCode: string;
  /** The project owner, as `ICreateWorksite.clientId`: one of the company's clients; absent or null, none. Unknown: 400, field `clientId`, `form.errors.unknownClient`. */
  clientId?: string | null;
}

/** What `POST /dao-imports/:id/validate` answers. */
export interface IDaoImportValidated {
  worksiteId: string;
}
