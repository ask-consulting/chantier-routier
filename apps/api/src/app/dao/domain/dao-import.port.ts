import type { DaoValidationPlan, DaoValidationRefusal } from './dao-validation';
import type { DaoImportFailure, DaoImportFileKind, DaoImportStatus, IDaoProposal } from '@chantia/shared';

/** A file of a draft, as kept: its bytes under `storageKey`. */
export interface DaoImportFileRecord {
  id: string;
  storageKey: string;
  kind: DaoImportFileKind;
  contentType: string;
  size: number;
  originalName: string;
  pages: number | null;
  /** Its text cut at a bound when it was read. */
  truncated: boolean;
}

/** A draft, as kept. `proposal` is what `daoProposalOf` returned, whole: the amounts are hidden when it is read. */
export interface DaoImportRecord {
  id: string;
  createdById: string | null;
  createdByName: string;
  status: DaoImportStatus;
  failure: DaoImportFailure | null;
  attempts: number;
  lot: string | null;
  proposal: unknown;
  /** The proposal's lines, kept with it: null before. */
  itemCount: number | null;
  worksiteId: string | null;
  validatedAt: Date | null;
  /** Raised by each change of the proposal. */
  version: number;
  /** The key and the body's fingerprint it was validated with: a validation sent again finds its own. */
  validateRequestId: string | null;
  validateDigest: string | null;
  createdAt: Date;
  files: DaoImportFileRecord[];
}

/** The drafts of the caller's company: no tenant in any signature, the Prisma layer scopes them. */
export const DAO_IMPORT_PORT = Symbol('DaoImportPort');

export interface DaoImportPort {
  /** « Prénom Nom » of an account of the company, kept on its drafts. */
  authorName(userId: string): Promise<string>;
  /** A draft being sent: `uploading`, never listed nor read, until `open`. */
  begin(draft: { id: string; organizationId: string; createdById: string; createdByName: string }): Promise<void>;
  /** A file's row, written before its bytes are put. Never on a draft ever taken to be read: one being deleted is `uploading` too. */
  addFile(draftId: string, file: DaoImportFileRecord): Promise<void>;
  /** Every file sent: `uploading` to `reading`, in line, in one statement. False when it is no longer `uploading`, was ever taken to be read, or is past `uploadMaxMs`. */
  open(id: string): Promise<boolean>;
  /**
   * Newest first, without their proposal — it may hold thousands of lines.
   * `createdById`: that account's only; null for every draft of the company.
   */
  list(createdById: string | null): Promise<Omit<DaoImportRecord, 'proposal'>[]>;
  find(id: string, createdById: string | null): Promise<DaoImportRecord | null>;
  /**
   * A draft to delete, taken out of everyone's reach in one statement: back to
   * `uploading`, seen by no one and never validated, its proposal gone. Only a
   * `ready` or `failed` one that made no worksite. Its files' keys, whose bytes
   * go next, then its row by `remove`; null out of reach; else why not.
   */
  withdraw(id: string, createdById: string | null): Promise<{ storageKeys: string[] } | 'notReady' | 'alreadyValidated' | null>;
  /** The draft and its files' rows, still `uploading`: their bytes are the caller's to take back. */
  remove(id: string): Promise<void>;
  /**
   * A reading's end, kept only while the draft is `reading` under this very
   * lease: the proposal and its lines' count in one write, or why it failed.
   * False when kept not — its lease ran out, another took it.
   */
  finish(id: string, lease: string, outcome: DaoReadingOutcome): Promise<boolean>;
  /** A PDF's pages or a Word document's parts, counted once it was read: what a source's page is checked against. */
  countPages(fileId: string, pages: number, truncated: boolean): Promise<void>;
  /** Back in line, this attempt not counted: what it needed was busy. False when no longer this lease's. */
  release(id: string, lease: string): Promise<boolean>;
  /**
   * « Relire »: a `failed` draft back to `reading`, its attempts from 0, at
   * the end of its company's line. Null out of reach; `notFailed` when it is
   * not `failed`; `spent` once read again `DAO_IMPORT_LIMITS.readAgains` times.
   */
  readAgain(id: string, createdById: string | null): Promise<DaoImportRecord | 'notFailed' | 'spent' | null>;
  /**
   * The proposal corrected (screen 2), in one statement and only on a `ready`
   * draft not validated, still at `version`: its version raised. Null out of
   * reach; else why it was kept not.
   */
  putProposal(id: string, createdById: string | null, version: number, proposal: IDaoProposal): Promise<DaoImportRecord | DaoProposalRefusal | null>;
  /**
   * The worksite made from the draft, in one transaction (docs/29): the draft
   * locked and its state checked again, the worksite, the draft's files
   * attached as its `dao_document` under the same keys, the sheet and its
   * sources, the schedule, then the draft marked. Null out of reach; else the
   * worksite made, the one made before by the same key and body, or why not.
   */
  validate(validation: DaoValidationWrite): Promise<DaoValidationOutcome | null>;
}

export interface DaoValidationWrite {
  id: string;
  /** That account's draft only; null for every draft of the company. */
  createdById: string | null;
  organizationId: string;
  userId: string;
  requestId: string;
  digest: string;
  version: number;
  worksite: { code: string; name: string; clientId: string | null };
  plan: DaoValidationPlan;
}

export type DaoValidationOutcome = { worksiteId: string } | { replay: string } | { refused: DaoValidationRefusal | 'codeTaken' | 'unknownClient' };

/** Why a corrected proposal was kept not: the draft is not ready, made its worksite already, or changed meanwhile. */
export type DaoProposalRefusal = 'notReady' | 'alreadyValidated' | 'stale';

export type DaoReadingOutcome = { proposal: IDaoProposal } | { failure: DaoImportFailure };

/**
 * The line of drafts to read, every company's: the one place that reads
 * across companies, and only ids. Each draft is then read in its own
 * company's context.
 */
export const DAO_IMPORT_QUEUE = Symbol('DaoImportQueue');

export interface DaoImportQueue {
  /**
   * A draft to read, leased for a while under a lease of its own, its attempt
   * counted; null when none waits. A company at a time per draft: none while
   * one of its drafts is leased, and the company taken longest ago first.
   */
  claim(): Promise<{ id: string; organizationId: string; lease: string } | null>;
  /** Drafts whose every attempt ended with no answer — a server gone mid-reading: `failed`. The number. */
  expire(): Promise<number>;
  /**
   * Drafts left `uploading` past the longest a sending may last — a request
   * cut, a server gone, a delete that failed — with their files' keys. By id,
   * `limit` at most, those after `after`: page by page, each is met once a run.
   */
  abandoned(after?: string, limit?: number): Promise<{ id: string; storageKeys: string[] }[]>;
  /** One of those, once every byte of it went: its row, still `uploading`. */
  drop(id: string): Promise<void>;
}
