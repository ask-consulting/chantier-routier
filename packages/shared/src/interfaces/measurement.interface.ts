import type { MeasurementStatus, SignatureMode } from '../enums/measurement.enums';

/**
 * One item of a statement: what the entries propose for the period, and what
 * was agreed. Quantities only — never a price nor an amount.
 */
export interface IMeasurementLine {
  contractItemId: string;
  number: string;
  label: string;
  unit: string;
  /**
   * Done to the end of the period, less what signed statements already kept.
   * Negative after a cut. The company's own figure, from its site records:
   * absent for an outside party, who reads what the statement claims.
   */
  proposedQuantity?: number;
  /** What the statement keeps; negative for a deduction. */
  quantity: number;
  /** Why it differs from the proposal, or deducts; null when it follows it. */
  note: string | null;
}

export interface IMeasurementStatement {
  id: string;
  worksiteId: string;
  /** 1, 2, 3… on the worksite. */
  number: number;
  periodStart: string;
  periodEnd: string;
  status: MeasurementStatus;
  /** Changes with every write: sent back with the next one. */
  version: number;
  createdByLabel: string;
  submittedAt: string | null;
  signedAt: string | null;
  signatureMode: SignatureMode | null;
  /** The engineer's account label, or the name an administrator typed for an offline signature. */
  signerName: string | null;
  /** Offline only: why it was recorded that way. */
  signatureReason: string | null;
  /** Who recorded an offline signature. */
  recordedByLabel: string | null;
  /** The reason it was last taken back to draft. */
  returnReason: string | null;
  /** Who sent it back to draft, the last time: a name, or null when nobody was recorded. */
  returnedByLabel: string | null;
  /** True when the engineer refused it; false when the company took it back. */
  returnedByEngineer: boolean;
  /** In the list, absent; read one by one. */
  lines?: IMeasurementLine[];
}

export interface ICreateMeasurementStatement {
  /** The last day the statement covers; it starts the day after the last one. */
  periodEnd: string;
}

export interface IAdjustMeasurementLine {
  version: number;
  quantity: number;
  /** Required when the quantity differs from the proposal, or is negative. */
  note?: string | null;
}

export interface IMeasurementTransition {
  version: number;
}

export interface IReturnMeasurementStatement extends IMeasurementTransition {
  reason: string;
}

export interface IOfflineSignature extends IMeasurementTransition {
  signerName: string;
  reason: string;
}
