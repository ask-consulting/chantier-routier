import type { DaoImportFailure, DaoImportStatus } from '@chantia/shared';

/** A file of a draft, as kept: its bytes under `storageKey`. */
export interface DaoImportFileRecord {
  id: string;
  storageKey: string;
  kind: 'pdf' | 'xlsx';
  contentType: string;
  size: number;
  originalName: string;
  pages: number | null;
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
  createdAt: Date;
  files: DaoImportFileRecord[];
}

/** The drafts of the caller's company: no tenant in any signature, the Prisma layer scopes them. */
export const DAO_IMPORT_PORT = Symbol('DaoImportPort');

export interface DaoImportPort {
  /** « Prénom Nom » of an account of the company, kept on its drafts. */
  authorName(userId: string): Promise<string>;
  /** The bytes of the company's drafts not validated: they count in its space. */
  draftBytes(): Promise<number>;
  create(draft: { id: string; organizationId: string; createdById: string; createdByName: string }, files: DaoImportFileRecord[]): Promise<DaoImportRecord>;
  /**
   * Newest first, without their proposal — it may hold thousands of lines.
   * `createdById`: that account's only; null for every draft of the company.
   */
  list(createdById: string | null): Promise<Omit<DaoImportRecord, 'proposal'>[]>;
  find(id: string, createdById: string | null): Promise<DaoImportRecord | null>;
  /** The draft and its files' rows: their bytes are the caller's to take back. */
  remove(id: string): Promise<void>;
}
