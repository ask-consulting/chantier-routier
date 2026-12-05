import type { IAdjustMeasurementLine } from '@chantia/shared';
import type { ExternalRole, UserRole } from '@chantia/shared';
import type { OfflineSignatureData } from '../domain/measurement.port';

/** The caller as the token says: its account. Its name is read by the handler. */
export interface Author {
  id: string;
}

/** `external`: the caller is an outside party, who reads no draft. Required: no default opens more. */
export class GetMeasurementStatementsQuery {
  constructor(
    readonly worksiteId: string,
    readonly external: boolean,
  ) {}
}

export class GetMeasurementStatementQuery {
  constructor(
    readonly id: string,
    readonly external: boolean,
  ) {}
}

export class CreateMeasurementStatementCommand {
  constructor(
    readonly organizationId: string,
    readonly worksiteId: string,
    readonly periodEnd: string,
    readonly writer: Author,
  ) {}
}

export class AdjustMeasurementLineCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly contractItemId: string,
    readonly data: IAdjustMeasurementLine,
  ) {}
}

export class ResetMeasurementLineCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly contractItemId: string,
    readonly version: number,
  ) {}
}

export class DeleteMeasurementStatementCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly version: number,
  ) {}
}

export class SubmitMeasurementStatementCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly version: number,
  ) {}
}

/** The caller as the token says: the decision is the handler's, not the route's alone. */
export interface Signer extends Author {
  role: UserRole;
  external: boolean;
  externalRole: ExternalRole | null;
}

/**
 * Back to draft. `by` names the way: the company takes it back, the engineer
 * refuses it — each route says which, and the handler checks the caller fits.
 */
export class ReturnMeasurementStatementCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly version: number,
    readonly reason: string,
    readonly returner: Signer,
    readonly by: 'company' | 'engineer',
  ) {}
}

export class SignMeasurementStatementCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly version: number,
    readonly signer: Signer,
  ) {}
}

export class RecordOfflineSignatureCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly version: number,
    readonly recorder: Signer,
    readonly data: OfflineSignatureData,
  ) {}
}
