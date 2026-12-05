import type { IMeasurementStatement } from '@chantia/shared';

export const MEASUREMENT_PORT = Symbol('MeasurementPort');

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
  list(worksiteId: string): Promise<IMeasurementStatement[]>;
  /** With its lines: live proposals in a draft, as stored once submitted. */
  find(id: string): Promise<IMeasurementStatement | null>;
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
  takeBack(organizationId: string, id: string, version: number, reason: string): Promise<IMeasurementStatement>;
  signOffline(
    organizationId: string,
    id: string,
    version: number,
    recorder: Writer,
    data: OfflineSignatureData,
  ): Promise<IMeasurementStatement>;
}
