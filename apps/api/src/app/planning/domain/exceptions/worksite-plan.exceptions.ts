import { PLAN_EDIT_ERRORS } from '@chantia/shared';
import { PLAN_PROPOSAL_ERRORS, PROGRESS_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** The dates of a planning are proposed over the worksite's period: it needs one. */
export class WorksitePeriodRequiredException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'The worksite needs a planned start and end date';
    super(message, [
      { field: 'plannedStartDate', code: 'form.errors.worksitePeriodRequired', message },
    ]);
  }
}

/**
 * The contract's items are linked to tasks of this planning: deleting it would
 * drop what the contract says they are for. They are unlinked first.
 */
export class PlanHasContractItemsException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Contract items are linked to tasks of this planning';
    super(message, [{ field: 'worksiteId', code: 'form.errors.planHasContractItems', message }]);
  }
}

/**
 * Expenses are booked on tasks of this planning — cancelled ones too, which
 * stay as they were entered: deleting it would leave them pointing nowhere.
 * Such a planning is not deleted any more.
 */
export class PlanHasExpensesException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Expenses are booked on tasks of this planning';
    super(message, [{ field: 'worksiteId', code: 'form.errors.planHasExpenses', message }]);
  }
}

/** 409: a lump sum on one of its tasks was paid in a closed month — what was paid keeps its task. */
export class PlanPaidException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'A lump sum on one of its tasks was paid in a closed month';
    super(message, [{ field: 'worksiteId', code: 'form.errors.planPaid', message }]);
  }
}

/** 409: a day's history names one of its lines (`timesheet_corrections`, kept by its key): never left naming nothing. */
export class PlanHasRecordsException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'A day’s history names a line of this planning';
    super(message, [{ field: 'worksiteId', code: PLAN_EDIT_ERRORS.planHasRecords, message }]);
  }
}

/** Starting over is deliberate: the planning has to be deleted first. */
export class WorksitePlanExistsException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This worksite already has a planning';
    super(message, [{ field: 'templateId', code: 'form.errors.worksitePlanExists', message }]);
  }
}

export class InvalidPlanSourceException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Name exactly one plan to start from';
    super(message, [{ field: 'templateId', code: 'form.errors.planSourceRequired', message }]);
  }
}

export class InvalidTaskDatesException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'A task cannot end before it starts';
    super(message, [{ field: 'plannedEnd', code: 'form.errors.taskEndBeforeStart', message }]);
  }
}

/** A phase or a task with subtasks takes its dates from them. */
export class TaskDatesFromChildrenException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This line takes its dates from the lines under it';
    super(message, [{ field: 'plannedStart', code: 'form.errors.taskDatesFromChildren', message }]);
  }
}

/** A phase or a task with subtasks takes its progress from them. */
export class TaskProgressFromChildrenException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This line takes its progress from the lines under it';
    super(message, [{ field: 'progress', code: 'form.errors.taskProgressFromChildren', message }]);
  }
}

/**
 * 410: lowering a box marked done by a percentage — reopening says why, under
 * its own right (docs/27). Provisional, until step 4 serves 410 for all.
 */
export class ManualProgressRemovedException extends DomainException {
  readonly kind: DomainErrorKind = 'gone';
  constructor() {
    const message = 'A task marked done is reopened with a reason, not by a percentage: update the app';
    super(message, [{ field: 'progress', code: PROGRESS_ERRORS.manualRemoved, message }]);
  }
}

/** A line linked to contract items takes its progress from the quantities done. */
export class TaskProgressFromQuantitiesException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This line takes its progress from the quantities recorded';
    super(message, [{ field: 'progress', code: 'form.errors.progressFromQuantities', message }]);
  }
}

/** Every member must be an active account of the organization. */
export class InvalidWorksiteMembersException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Every member must be an active account of the organization';
    super(message, [{ field: 'members', code: 'form.errors.unknownMember', message }]);
  }
}

/** A member's profile must be one of the organization's. */
export class UnknownAccessProfileException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Every profile must be one of the organization';
    super(message, [{ field: 'members', code: 'form.errors.unknownProfile', message }]);
  }
}

/** People and machines go on tasks and subtasks: a phase is only their sum. */
export class TaskNotAssignableException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'People, machines and materials go on tasks, not on a phase';
    super(message, [{ field: 'taskId', code: 'form.errors.taskNotAssignable', message }]);
  }
}

export class WorkerNotAvailableException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This worker is unknown or no longer active';
    super(message, [{ field: 'workerId', code: 'form.errors.workerNotAvailable', message }]);
  }
}

export class AlreadyOnTaskException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(field: 'workerId' | 'equipmentAssignmentId' | 'materialId') {
    const message = 'Already on this task';
    super(message, [{ field, code: 'form.errors.alreadyOnTask', message }]);
  }
}

/** A lump sum has no default: it is agreed for each task. */
export class TaskRateRequiredException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Paid by the task: the amount for the task is required';
    super(message, [{ field: 'rate', code: 'form.errors.taskRateRequired', message }]);
  }
}

export class EquipmentNotOnWorksiteException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'This machine is not booked on the worksite of the task';
    super(message, [
      { field: 'equipmentAssignmentId', code: 'form.errors.equipmentNotOnWorksite', message },
    ]);
  }
}

export class UnknownMaterialException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'No such material in the catalog or among the organization’s own';
    super(message, [{ field: 'materialId', code: 'form.errors.unknownMaterial', message }]);
  }
}

/** On no task there is no lump sum to agree: by the day or the hour. */
export class WorksitePayModeException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Attached to the worksite on no task: paid by the day or the hour';
    super(message, [{ field: 'payMode', code: 'form.errors.worksitePayMode', message }]);
  }
}

export class AlreadyOnWorksiteException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Already attached to this worksite';
    super(message, [{ field: 'workerId', code: 'form.errors.alreadyOnWorksite', message }]);
  }
}

/** A raise starts today or later: it never rewrites days already worked. */
export class RateChangeInPastException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'A change of rate starts today or later: past days keep their rate';
    super(message, [{ field: 'effectiveFrom', code: 'form.errors.rateChangeInPast', message }]);
  }
}

/** No rate given, and none to start from that the caller may read: one is asked for. */
export class RateToSetException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Give the rate: there is none to start from';
    super(message, [{ field: 'rate', code: 'form.errors.rateToSet', message }]);
  }
}

/** Setting a rate on a worksite takes reading that worksite's budget. */
export class TeamRateWithoutBudgetException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'Setting a rate needs budget:read on the worksite';
    super(message, [{ field: 'rate', code: 'form.errors.rateNeedsBudget', message }]);
  }
}

/** 400: a control line takes its progress from its checks only. */
export class ProgressByCheckException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    const message = 'A control line takes its progress from its checks';
    super(message, [{ field: 'progress', code: PROGRESS_ERRORS.controlByCheck, message }]);
  }
}

/** 409: the progress changed since it was read — read it again. */
export class ProgressChangedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'The progress changed since it was read';
    super(message, [{ field: 'previousProgress', code: PROGRESS_ERRORS.progressChanged, message }]);
  }
}

/** 400: a line under a subtask — the planning has three levels. */
export class TaskTooDeepException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    const message = 'A subtask has no line under it';
    super(message, [{ field: 'parentId', code: PLAN_EDIT_ERRORS.taskTooDeep, message }]);
  }
}

/** 400: the line to follow is not beside the new one. */
export class AfterNotSiblingException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor() {
    const message = 'afterId must be a line under the same parent';
    super(message, [{ field: 'afterId', code: PLAN_EDIT_ERRORS.afterNotSibling, message }]);
  }
}

/** 409: a lowest line that holds something gets no line under it — one beside it instead. */
export class TaskInUseException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'This line is used already: add a line beside it';
    super(message, [{ field: 'parentId', code: PLAN_EDIT_ERRORS.taskInUse, message }]);
  }
}

/** 409: a completed worksite's planning no longer changes. */
export class PlanOfCompletedWorksiteException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'The worksite is completed: its planning no longer changes';
    super(message, [{ field: 'worksiteId', code: PLAN_EDIT_ERRORS.worksiteCompleted, message }]);
  }
}

/** 400: a planning line's change that is malformed — dates not paired, or nothing to change. */
export class InvalidLineChangeException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(field: 'plannedEnd' | 'label', message: string) {
    super(message, [{ field, code: 'form.errors.invalid', message }]);
  }
}

/** 409: a fact is recorded on the line or one under it — it is not deleted; it may be renamed. */
export class TaskHasRecordsException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor() {
    const message = 'Records are kept on this line or one under it: it is not deleted';
    super(message, [{ field: 'id', code: PLAN_EDIT_ERRORS.taskHasRecords, message }]);
  }
}

/** 400, `phases`: the proposal sent back breaks a rule — the line at fault in `params.key` (docs/28). */
export class PlanProposalRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';
  constructor(code: keyof typeof PLAN_PROPOSAL_ERRORS, key?: string) {
    const message = 'The planning proposed cannot be created as sent';
    super(message, [{ field: 'phases', code: PLAN_PROPOSAL_ERRORS[code], message, ...(key === undefined ? {} : { params: { key } }) }]);
  }
}

/** 409: the schedule changed since the proposal, or the worksite has a planning now (docs/28). */
export class PlanProposalConflictException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';
  constructor(reason: 'contractChanged' | 'planExists') {
    const message = reason === 'contractChanged' ? 'The schedule changed since the proposal: read a new one' : 'This worksite already has a planning';
    super(message, [{ field: reason === 'contractChanged' ? 'contractVersion' : 'worksiteId', code: PLAN_PROPOSAL_ERRORS[reason], message }]);
  }
}
