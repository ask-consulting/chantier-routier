import type { IAdjustMeasurementLine } from '@chantia/shared';
import type { UserRole } from '@chantia/shared';
import type { OfflineSignatureData } from '../domain/measurement.port';

/** The caller as the token says: its account. Its name is read by the handler. */
export interface Author {
  id: string;
}

export class GetMeasurementStatementsQuery {
  constructor(readonly worksiteId: string) {}
}

export class GetMeasurementStatementQuery {
  constructor(readonly id: string) {}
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

export class ReturnMeasurementStatementCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly version: number,
    readonly reason: string,
  ) {}
}

/** The caller as the token says: the decision is the handler's, not the route's alone. */
export interface Signer extends Author {
  role: UserRole;
  external: boolean;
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
