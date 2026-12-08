import { PLAN_EDIT_ERRORS, QUANTITY_ERRORS, WORKSITE_CONTRACT_ERRORS } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';

/** A number, a label or a unit that is empty once its spaces are gone. */
export class InvalidContractItemException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: string) {
    const message = `The item's ${field} cannot be empty`;
    super(message, [{ field, code: 'form.errors.required', message }]);
  }
}

/**
 * A price is set by whoever may see prices: `budget:read` on the worksite.
 * Refused rather than ignored, so that its author knows it was not taken.
 */
export class PriceWithoutBudgetException extends DomainException {
  readonly kind: DomainErrorKind = 'forbidden';

  constructor() {
    const message = 'Setting a price needs to see the worksite’s prices';
    super(message, [{ field: 'unitPrice', code: 'form.errors.priceNeedsBudget', message }]);
  }
}

/** Two current items of one worksite never share a number. */
export class ContractItemNumberTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Another item of this worksite already has this number';
    super(message, [{ field: 'number', code: 'form.errors.contractItemNumberTaken', message }]);
  }
}

/** An item the planning relies on is unlinked from its tasks first, on purpose. */
export class ContractItemInUseException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Tasks of the planning are linked to this item';
    super(message, [{ field: 'id', code: 'form.errors.contractItemInUse', message }]);
  }
}

/** An item a measurement statement keeps stays on the schedule: its quantities are on record. */
export class ContractItemInStatementException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'A measurement statement keeps this item';
    super(message, [{ field: 'id', code: 'form.errors.contractItemInStatement', message }]);
  }
}

/**
 * Items go on the lowest lines of the planning: a line with lines under it
 * takes its quantities, and its progress, from them.
 */
export class TaskNotLeafException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor() {
    const message = 'Contract items go on the lowest lines of the planning';
    super(message, [{ field: 'taskId', code: 'form.errors.taskNotLeaf', message }]);
  }
}

/** A share names an item that is not a current one of the task's worksite. */
export class UnknownContractItemException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(index: number) {
    const message = `Share ${index + 1}: no such item on this worksite`;
    super(message, [{ field: `items.${index}.contractItemId`, code: 'form.errors.unknownContractItem', message }]);
  }
}

/** A share's planned stretch with one end, or ending before it starts. */
export class InvalidShareStretchException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(index: number, end: 'plannedPkStartM' | 'plannedPkEndM', code: string) {
    const message = `Share ${index + 1}: a planned stretch has both ends, in order, or none`;
    super(message, [{ field: `items.${index}.${end}`, code, message }]);
  }
}

/** One share per item and task: two would be added up without anyone meaning it. */
export class DuplicateContractItemShareException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(index: number) {
    const message = `Share ${index + 1}: this item is already on the task`;
    super(message, [{ field: `items.${index}.contractItemId`, code: 'form.errors.alreadyOnTask', message }]);
  }
}

/** A quantity's day, amount or stretch that cannot be a measurement. */
export class InvalidQuantityEntryException extends DomainException {
  readonly kind: DomainErrorKind = 'invalid-input';

  constructor(field: 'doneOn' | 'pkStartM' | 'pkEndM' | 'reason', code: string, message: string) {
    super(message, [{ field, code, message }]);
  }
}

/**
 * The past does not move: once quantities are recorded against an item, its
 * price and its contract quantity change through an amendment (L1b-6).
 */
export class ContractItemMeasuredException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  /** `unit`: a task's own quantity, whose unit no longer changes once measured (docs/27). */
  constructor(field: 'unitPrice' | 'unit' = 'unitPrice') {
    const message = 'Quantities are recorded against this item: its price and quantity are those of the contract';
    super(message, [{ field, code: 'form.errors.contractItemMeasured', message }]);
  }
}

/** A completed worksite is closed to new quantities. */
export class WorksiteCompletedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(field: 'doneOn' | 'plannedQuantity' = 'doneOn') {
    const message = 'This worksite is completed: no more quantities are recorded on it';
    super(message, [{ field, code: 'form.errors.worksiteCompleted', message }]);
  }
}

/** An amount for a worksite with no market sheet yet: its facts come first (docs/28). */
export class WorksiteContractNoneException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This worksite has no market sheet yet: give its facts first';
    super(message, [{ field: 'worksiteId', code: WORKSITE_CONTRACT_ERRORS.none, message }]);
  }
}

/** A worksite's market sheet is not changed once the worksite is completed (docs/28). */
export class WorksiteContractSheetCompletedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This worksite is completed: its market sheet no longer changes';
    super(message, [{ field: 'worksiteId', code: 'form.errors.worksiteCompleted', message }]);
  }
}

/**
 * Why a task's own quantity is refused (docs/27), 409 on `plannedQuantity`:
 * items of the schedule or a quantity of its own already (`mixed`), marked
 * done, a control line, or a line with lines under it.
 */
export class TaskOwnMeasureRefusedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(reason: 'mixed' | 'done' | 'control' | 'children') {
    const { code, message } = {
      mixed: { code: PLAN_EDIT_ERRORS.taskMeasureMixed, message: 'A task has items of the schedule or a quantity of its own, never both' },
      done: { code: PLAN_EDIT_ERRORS.taskDone, message: 'The task is marked done: reopen it first' },
      control: { code: PLAN_EDIT_ERRORS.taskIsControl, message: 'A control line takes its progress from its checks' },
      children: { code: PLAN_EDIT_ERRORS.taskHasChildren, message: 'The line has lines under it' },
    }[reason];
    super(message, [{ field: 'plannedQuantity', code, message }]);
  }
}

/** `PUT …/contract-items` on a task marked done: reopened first, as before a quantity of its own (docs/27). */
export class TaskMarkedDoneException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'The task is marked done: reopen it first';
    super(message, [{ field: 'items', code: PLAN_EDIT_ERRORS.taskDone, message }]);
  }
}

/** `PUT …/contract-items` on a task with a quantity of its own: never both (docs/27). */
export class TaskHasOwnMeasureException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'The task has a quantity of its own: it takes no item of the schedule';
    super(message, [{ field: 'items', code: PLAN_EDIT_ERRORS.taskMeasureMixed, message }]);
  }
}

/**
 * A completed worksite's schedule is closed: no new item — typed or imported
 * — and no change to how its tasks share the items, which would move the
 * planned quantity of a share already measured. Said on `field`: the item's
 * number, the imported file, or the task's list of items.
 */
export class ScheduleClosedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor(field: 'number' | 'file' | 'items') {
    const message = 'This worksite is completed: its schedule and its shares no longer change';
    super(message, [{ field, code: 'form.errors.scheduleClosed', message }]);
  }
}

/** A share that carries quantities is not removed: they would be lost with it. */
export class ShareMeasuredException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'Quantities are recorded on an item taken off this task';
    super(message, [{ field: 'items', code: 'form.errors.shareMeasured', message }]);
  }
}

/** An item deleted between the check of a task's list and its writing. */
export class ContractItemRemovedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'An item of this list was deleted meanwhile: reload it';
    super(message, [{ field: 'items', code: 'form.errors.contractItemRemoved', message }]);
  }
}

/** A task's share of an item taken off it meanwhile: nothing to record on. */
export class ShareRemovedException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This item was taken off the task meanwhile: reload it';
    super(message, [{ field: 'quantity', code: 'form.errors.shareRemoved', message }]);
  }
}

/** 409: the entry's key, taken by another request — another author, another share, or another body. Nothing of that entry is said. */
export class QuantityClientIdTakenException extends DomainException {
  readonly kind: DomainErrorKind = 'conflict';

  constructor() {
    const message = 'This key was used for another entry';
    super(message, [{ field: 'clientId', code: QUANTITY_ERRORS.clientIdTaken, message }]);
  }
}
