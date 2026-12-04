import { ICreateContractItem, IContractItem, ITaskContractItem, ITaskContractItemShare, IUpdateContractItem } from '@chantia/shared';

export const CONTRACT_PORT = Symbol('CONTRACT_PORT');

/** No tenant in any signature: the Prisma layer scopes these to the caller. */
export interface ContractPort {
  /** The worksite's current items, in schedule order, with how much the tasks share. */
  listItems(worksiteId: string): Promise<IContractItem[]>;
  /** A current item; `null` when deleted, unknown, or another company's. */
  findItem(id: string): Promise<IContractItem | null>;
  /** Placed after the worksite's last item. Throws on a number already taken. */
  createItem(organizationId: string, worksiteId: string, data: ICreateContractItem): Promise<IContractItem>;
  /** Throws on a number already taken. */
  updateItem(id: string, data: IUpdateContractItem): Promise<IContractItem>;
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
  /** Replaces every share of the task, in one transaction. */
  replaceShares(organizationId: string, taskId: string, shares: readonly ITaskContractItemShare[]): Promise<ITaskContractItem[]>;
}
