import {
  ICreateContractItem,
  IContractItem,
  IQuantityEntry,
  ITaskContractItem,
  ITaskContractItemShare,
  IUpdateContractItem,
  IContractImportLine,
} from '@chantia/shared';
import { QuantityEntryData } from './quantity-entry';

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

export const CONTRACT_PORT = Symbol('CONTRACT_PORT');

/** No tenant in any signature: the Prisma layer scopes these to the caller. */
export interface ContractPort {
  /** The worksite's current items, in schedule order, with how much the tasks share. */
  listItems(worksiteId: string): Promise<IContractItem[]>;
  /** A current item; `null` when deleted, unknown, or another company's. */
  findItem(id: string): Promise<IContractItem | null>;
  /** Placed after the worksite's last item. Throws on a number already taken. */
  createItem(organizationId: string, worksiteId: string, data: ICreateContractItem): Promise<IContractItem>;
  /** The numbers the worksite's schedule already uses. */
  itemNumbers(worksiteId: string): Promise<Set<string>>;
  /**
   * The lines of an imported file, after the last item, all or none. A number
   * taken in the meantime refuses the whole import, on that line's row.
   */
  createItems(organizationId: string, worksiteId: string, lines: readonly IContractImportLine[]): Promise<number>;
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
   * `'deleted'`, `'linked'`, or `'missing'` when there is no such current item.
   */
  deleteItem(id: string): Promise<'deleted' | 'linked' | 'missing'>;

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

  /** `null` when the share does not exist for the caller. */
  findShare(id: string): Promise<ShareRef | null>;
  /**
   * Records the quantity and recomputes the task's progress, in one
   * transaction, the task locked: two entries at once count each other.
   */
  recordQuantity(organizationId: string, share: ShareRef, entry: QuantityEntryData, enteredById: string): Promise<IQuantityEntry>;
  /** The worksite's entries, newest first, narrowed to a task or an item. */
  listQuantities(worksiteId: string, filter: { taskId?: string; contractItemId?: string }): Promise<IQuantityEntry[]>;
}
