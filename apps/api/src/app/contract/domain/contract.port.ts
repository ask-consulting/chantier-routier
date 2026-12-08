import {
  ICreateContractItem,
  IQuantityCorrection,
  IContractItem,
  IContractSection,
  IQuantityEntry,
  ITaskContractItem,
  ITaskContractItemShare,
  IUpdateContractItem,
  IUpdateTaskOwnMeasure,
  IContractImportLine,
  IContractImportSection,
  ILinearView,
} from '@chantia/shared';
import { QuantityCorrectionData, QuantityEntryData } from './quantity-entry';

/** A queued entry's key and what its request said: one entry however many times it is sent. */
export interface QuantityKey {
  clientId: string;
  requestDigest: string;
}

/** A task's share of an item, as a quantity is recorded against it. */
export interface ShareRef {
  id: string;
  taskId: string;
  contractItemId: string;
  worksiteId: string;
  /** A completed worksite takes no more quantities. */
  worksiteCompleted: boolean;
  /** Its planned start, `YYYY-MM-DD`: nothing is done on it before. */
  worksiteStartsOn: string | null;
}

/** A recorded quantity, as a correction is made to it. */
export interface EntryRef {
  id: string;
  taskId: string;
  worksiteCompleted: boolean;
  worksiteStartsOn: string | null;
}

/** Who corrects: the account, and its email as it was then. */
export interface Corrector {
  id: string;
  label: string;
}

/**
 * What became of a task's own quantity (docs/27): written, or why not — an
 * unknown task, none to change, a completed worksite, items of the schedule or
 * one already (`mixed`), marked done, a control, a parent, or a unit changed
 * once measured.
 */
export type OwnMeasureOutcome = 'written' | 'unknown' | 'none' | 'completed' | 'mixed' | 'done' | 'control' | 'children' | 'measured';

export const CONTRACT_PORT = Symbol('CONTRACT_PORT');

/** No tenant in any signature: the Prisma layer scopes these to the caller. */
export interface ContractPort {
  /** The worksite's current items, in schedule order, with how much the tasks share. */
  listItems(worksiteId: string): Promise<IContractItem[]>;
  /** The worksite's chapters (docs/28), in order. */
  listSections(worksiteId: string): Promise<IContractSection[]>;
  /** A current item; `null` when deleted, unknown, or another company's. */
  findItem(id: string): Promise<IContractItem | null>;
  /** Placed after the worksite's last item. Throws on a number already taken. */
  createItem(organizationId: string, worksiteId: string, data: ICreateContractItem): Promise<IContractItem>;
  /** The numbers the worksite's schedule already uses. */
  itemNumbers(worksiteId: string): Promise<Set<string>>;
  /** The worksite's numbered chapters, number → label. */
  sectionLabels(worksiteId: string): Promise<Map<string, string>>;
  /**
   * The lines of an imported file, after the last item, all or none. A number
   * taken in the meantime refuses the whole import, on that line's row. Their
   * chapters first: one of the worksite reused, never changed — by its
   * number, or by its label when it has none — the others created after its
   * own. Returns how many items and chapters were created.
   */
  createItems(
    organizationId: string,
    worksiteId: string,
    lines: readonly IContractImportLine[],
    sections: readonly IContractImportSection[],
  ): Promise<{ created: number; sections: number }>;
  /**
   * Throws on a number already taken. With `frozenOnceMeasured`, writes only if
   * no quantity is recorded against the item, in the same statement: `null`
   * when there is one.
   */
  updateItem(
    organizationId: string,
    id: string,
    data: IUpdateContractItem,
    frozenOnceMeasured: boolean,
  ): Promise<IContractItem | null>;
  /**
   * Soft-deletes the item unless a task is linked to it, in one statement:
   * `'deleted'`, `'linked'`, `'inStatement'` (a statement keeps it), or `'missing'` when there is no such current item.
   */
  deleteItem(id: string): Promise<'deleted' | 'linked' | 'inStatement' | 'missing'>;

  /** `null` when the task does not exist for the caller. */
  findTask(id: string): Promise<{ worksiteId: string; isLeaf: boolean } | null>;
  /** Of these ids, those that are current items of the worksite. */
  currentItemIds(worksiteId: string, ids: readonly string[]): Promise<Set<string>>;
  taskShares(taskId: string): Promise<ITaskContractItem[]>;
  /**
   * Replaces every share of the task, in one transaction, and recomputes its
   * progress. Throws `ShareMeasuredException` when a share left out carries
   * quantities — the database refuses to drop them.
   */
  replaceShares(organizationId: string, taskId: string, shares: readonly ITaskContractItemShare[]): Promise<ITaskContractItem[]>;
  /** Gives a task its own quantity (`create`), or changes it (`update`), under the task's lock. */
  setOwnMeasure(organizationId: string, taskId: string, measure: IUpdateTaskOwnMeasure, mode: 'create' | 'update'): Promise<OwnMeasureOutcome>;

  /** `null` when the share does not exist for the caller. */
  findShare(id: string): Promise<ShareRef | null>;
  /**
   * Records the quantity and recomputes the task's progress, in one
   * transaction, the task locked: two entries at once count each other.
   */
  recordQuantity(organizationId: string, share: ShareRef, entry: QuantityEntryData, enteredById: string, key?: QuantityKey): Promise<IQuantityEntry>;
  /** The entry recorded under this key in the caller's company, with who entered it and what the request said — `null` for none. */
  findQuantityByClientId(clientId: string): Promise<{ entry: IQuantityEntry; enteredById: string; requestDigest: string | null } | null>;
  /** The worksite's entries, newest first, narrowed to a task or an item. */
  listQuantities(worksiteId: string, filter: { taskId?: string; contractItemId?: string }): Promise<IQuantityEntry[]>;

  /** `null` when the entry does not exist for the caller. */
  findEntry(id: string): Promise<EntryRef | null>;
  /**
   * Changes the entry and writes what it said before, then recomputes the
   * task's progress — one transaction, the entry locked first: two
   * corrections of one entry run one after the other, each on the last.
   */
  correctQuantity(
    organizationId: string,
    entry: EntryRef,
    correction: QuantityCorrectionData,
    corrector: Corrector,
  ): Promise<IQuantityEntry>;
  /** The corrections of an entry, oldest first. */
  listCorrections(entryId: string): Promise<IQuantityCorrection[]>;

  /**
   * The worksite's linear view: its shares of current items, in schedule then
   * planning order, a page at a time; the extent over the whole worksite.
   */
  linearView(organizationId: string, worksiteId: string, page: number, limit: number): Promise<ILinearView>;
}
