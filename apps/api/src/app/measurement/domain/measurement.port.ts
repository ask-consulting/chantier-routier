import type { IMeasurementStatement, MeasurementStatus } from '@chantia/shared';

export const MEASUREMENT_PORT = Symbol('MeasurementPort');

/**
 * The resource's name in a 404: the permissions guard's own, so that a
 * statement hidden from the caller answers exactly as one that is not there.
 */
export const STATEMENT = 'measurementStatement';

/**
 * Who writes — its label kept with what it wrote: the name the company sees
 * of the account, never its email (an outside party reads the statement).
 */
export interface Writer {
  id: string;
  label: string;
}

export interface OfflineSignatureData {
  signerName: string;
  reason: string;
}

/**
 * The statements of a worksite. Every write locks the worksite first, then
 * the statement: numbers, periods and what statements keep together are
 * checked under it.
 */
export interface MeasurementPort {
  /** Those in one of the statuses given: the caller's own view (`visibleStatuses`). */
  list(worksiteId: string, statuses: readonly MeasurementStatus[]): Promise<IMeasurementStatement[]>;
  /** With its lines: live proposals in a draft, as stored once submitted. Null outside the statuses given. */
  find(id: string, statuses: readonly MeasurementStatus[]): Promise<IMeasurementStatement | null>;
  create(organizationId: string, worksiteId: string, periodEnd: string, writer: Writer): Promise<IMeasurementStatement>;
  adjustLine(
    organizationId: string,
    id: string,
    contractItemId: string,
    data: { version: number; quantity: number; note: string | null },
  ): Promise<IMeasurementStatement>;
  /** Back to the proposal: the adjustment is dropped. */
  resetLine(organizationId: string, id: string, contractItemId: string, version: number): Promise<IMeasurementStatement>;
  deleteDraft(organizationId: string, id: string, version: number): Promise<void>;
  submit(organizationId: string, id: string, version: number): Promise<IMeasurementStatement>;
  /** Back to draft with the reason, and who sent it back: the company, or the engineer refusing it. */
  takeBack(
    organizationId: string,
    id: string,
    version: number,
    data: { reason: string; returner: Writer; byEngineer: boolean },
  ): Promise<IMeasurementStatement>;
  /** The engineer's own signature, from the outside party's account. */
  signExternal(organizationId: string, id: string, version: number, signer: Writer): Promise<IMeasurementStatement>;
  signOffline(
    organizationId: string,
    id: string,
    version: number,
    recorder: Writer,
    data: OfflineSignatureData,
  ): Promise<IMeasurementStatement>;
}
