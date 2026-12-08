/**
 * Where an item of the schedule comes from: the contract as signed, or an
 * amendment added since (new item, new price). Kept apart from the start so
 * that the contract's own figures never move under an amendment.
 */
export enum ContractItemOrigin {
  CONTRACT = 'contract',
  AMENDMENT = 'amendment',
  /**
   * A task's own quantity, for a task with no item of the schedule (docs/27):
   * price 0, never on the schedule, a statement, the cost or an export.
   */
  TASK = 'task',
}
