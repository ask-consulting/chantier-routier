import {
  ICorrectQuantity,
  ICreateContractItem,
  IRecordQuantity,
  ISetTaskContractItems,
  IUpdateContractItem,
  IUpdateTaskOwnMeasure,
} from '@chantia/shared';

/** Whether the caller sees money on a worksite: `budget:read` there. */
export type PricesOn = (worksiteId: string) => boolean;

export class GetContractItemsQuery {
  constructor(
    readonly worksiteId: string,
    readonly withPrices: boolean,
  ) {}
}

export class GetContractSectionsQuery {
  constructor(readonly worksiteId: string) {}
}

export class CreateContractItemCommand {
  constructor(
    readonly organizationId: string,
    readonly worksiteId: string,
    readonly data: ICreateContractItem,
    readonly withPrices: boolean,
  ) {}
}

export class UpdateContractItemCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly data: IUpdateContractItem,
    readonly withPrices: PricesOn,
  ) {}
}

export class DeleteContractItemCommand {
  constructor(readonly id: string) {}
}

export class GetTaskContractItemsQuery {
  constructor(
    readonly taskId: string,
    readonly withPrices: PricesOn,
  ) {}
}

export class SetTaskContractItemsCommand {
  constructor(
    readonly organizationId: string,
    readonly taskId: string,
    readonly data: ISetTaskContractItems,
    readonly withPrices: PricesOn,
  ) {}
}

/** A task's own quantity (docs/27): given (`create`) or changed (`update`). */
export class SetTaskOwnMeasureCommand {
  constructor(
    readonly organizationId: string,
    readonly taskId: string,
    readonly data: IUpdateTaskOwnMeasure,
    readonly mode: 'create' | 'update',
    readonly withPrices: PricesOn,
  ) {}
}

export class RecordQuantityCommand {
  constructor(
    readonly organizationId: string,
    readonly shareId: string,
    readonly userId: string,
    readonly data: IRecordQuantity,
  ) {}
}

export class GetLinearViewQuery {
  constructor(
    readonly organizationId: string,
    readonly worksiteId: string,
    readonly page: number,
    readonly limit: number,
  ) {}
}

export class GetQuantitiesQuery {
  constructor(
    readonly worksiteId: string,
    readonly filter: { taskId?: string; contractItemId?: string },
  ) {}
}

export class CorrectQuantityCommand {
  constructor(
    readonly organizationId: string,
    readonly entryId: string,
    /** The account, and its email as it is now — kept with the correction. */
    /** Who corrects, as the token says; named by the handler. */
    readonly corrector: { id: string },
    readonly data: ICorrectQuantity,
  ) {}
}

export class GetQuantityCorrectionsQuery {
  constructor(readonly entryId: string) {}
}
