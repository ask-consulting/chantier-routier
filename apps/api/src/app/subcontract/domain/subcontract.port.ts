/** A contract as stored, its money in millimes, with what the list reads of it. */
export interface SubcontractRow {
  id: string;
  worksiteId: string;
  supplierId: string;
  /** Read at reading time, a deleted supplier's included. Never its tax id, phone or address. */
  supplierName: string;
  label: string;
  amount: number;
  retentionRateBp: number;
  version: number;
  taskIds: string[];
  lastStatement: { id: string; percent: number; statedOn: string; byId: string | null; amount: number } | null;
  /** The linked expenses not cancelled. */
  paid: number;
}

export interface NewSubcontract {
  organizationId: string;
  worksiteId: string;
  requestId: string;
  /** What was asked under that key, to tell a resend from another contract. */
  requestDigest: string;
  supplierId: string;
  label: string;
  amount: number;
  retentionRateBp: number;
  taskIds: string[];
  createdById: string;
}

export interface SubcontractChange {
  organizationId: string;
  worksiteId: string;
  id: string;
  version: number;
  byId: string;
  /** With its reason: an amendment. Only ever sent by a caller with `budget:read`. */
  amendment?: { amount: number; reason: string };
  label?: string;
  taskIds?: string[];
}

export interface SubcontractKey {
  id: string;
  worksiteId: string;
  createdById: string | null;
  requestDigest: string;
}

export const SUBCONTRACT_PORT = Symbol('SubcontractPort');

export interface SubcontractPort {
  /** The contract kept under this key in the caller's company, whoever wrote it. */
  byRequestId(requestId: string): Promise<SubcontractKey | null>;
  /** The worksite of a contract of the caller's company, on a live worksite; null: none. */
  worksiteOf(id: string): Promise<string | null>;
  /** A supplier of the caller's company, not deleted. */
  supplierLive(supplierId: string): Promise<boolean>;
  list(worksiteId: string): Promise<SubcontractRow[]>;
  /** Under the worksite's and the lines' locks; refusals thrown. */
  create(contract: NewSubcontract): Promise<string>;
  /** Under the contract's lock; null: none of this worksite. */
  change(change: SubcontractChange): Promise<'changed' | null>;
  /** Under the contract's lock; null: none of this worksite. */
  remove(organizationId: string, worksiteId: string, id: string): Promise<'removed' | null>;
}
