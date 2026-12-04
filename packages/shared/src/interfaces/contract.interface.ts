import { ContractItemOrigin } from '../enums/contract.enums';

/**
 * One item of a worksite's contract schedule (bordereau des prix / détail
 * quantitatif) — « 3.2.1 Couche de base en grave concassée, m3, 42 000, 1 850 ».
 *
 * `unitPrice` and `contractValue` are money, in the currency's smallest unit:
 * absent for a caller without `budget:read` on the worksite.
 */
export interface IContractItem {
  id: string;
  worksiteId: string;
  /** As printed on the schedule — « 3.2.1 » — unique on the worksite. */
  number: string;
  label: string;
  /** As printed too: m3, m2, ml, t, u, ft, ens… */
  unit: string;
  unitPrice?: number;
  contractQuantity: number;
  /** contractQuantity × unitPrice, rounded once. */
  contractValue?: number;
  origin: ContractItemOrigin;
  position: number;
  /** How much of the item the planning's tasks share between them. */
  allocated: number;
  /** More is shared out than the contract holds: said, never refused. */
  overAllocated: boolean;
}

export interface ICreateContractItem {
  number: string;
  label: string;
  unit: string;
  /**
   * Set only with `budget:read` on the worksite. Left out, the item is stored
   * at 0 — a price still to enter, by whoever may see prices.
   */
  unitPrice?: number;
  contractQuantity: number;
}

export type IUpdateContractItem = Partial<ICreateContractItem>;

/** The share of an item given to one task of the planning. */
export interface ITaskContractItem {
  id: string;
  taskId: string;
  contractItemId: string;
  number: string;
  label: string;
  unit: string;
  plannedQuantity: number;
  /** Money, behind `budget:read` like the item's. */
  unitPrice?: number;
  plannedValue?: number;
}

export interface ITaskContractItemShare {
  contractItemId: string;
  plannedQuantity: number;
}

/** Every item a task covers, replacing what it covered before. */
export interface ISetTaskContractItems {
  items: ITaskContractItemShare[];
}
