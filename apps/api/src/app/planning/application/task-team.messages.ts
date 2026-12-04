import { IAccessGrant, IAssignTaskWorker, IAttachWorksiteWorker, IChangeRate } from '@chantia/shared';

export class GetTaskTeamQuery {
  constructor(
    public readonly worksiteId: string,
    /** Whether the caller may read budgets: rates are money. */
    public readonly withRates: boolean,
  ) {}
}

export class AssignTaskWorkerCommand {
  constructor(
    public readonly organizationId: string,
    public readonly taskId: string,
    public readonly data: IAssignTaskWorker,
    /** What the caller may read: the rate is money (see `teamMoney`). */
    public readonly grant: IAccessGrant,
    /** Written in the worker's rate history. */
    public readonly changedById: string | null = null,
  ) {}
}

export class RemoveTaskWorkerCommand {
  constructor(public readonly id: string) {}
}

export class LinkTaskEquipmentCommand {
  constructor(
    public readonly organizationId: string,
    public readonly taskId: string,
    public readonly equipmentAssignmentId: string,
  ) {}
}

export class UnlinkTaskEquipmentCommand {
  constructor(public readonly id: string) {}
}

export class AttachWorksiteWorkerCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly data: IAttachWorksiteWorker,
    /** What the caller may read: the rate is money (see `teamMoney`). */
    public readonly grant: IAccessGrant,
    /** Written in the worker's rate history. */
    public readonly changedById: string | null = null,
  ) {}
}

export class DetachWorksiteWorkerCommand {
  constructor(public readonly id: string) {}
}

/** A raise, or another change of rate, on a task assignment. */
export class ChangeTaskWorkerRateCommand {
  constructor(
    public readonly id: string,
    public readonly data: IChangeRate,
    public readonly changedById: string | null = null,
  ) {}
}

/** A raise, or another change of rate, on an attachment to a worksite. */
export class ChangeWorksiteWorkerRateCommand {
  constructor(
    public readonly id: string,
    public readonly data: IChangeRate,
    public readonly changedById: string | null = null,
  ) {}
}
