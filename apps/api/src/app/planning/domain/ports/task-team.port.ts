import { ITaskTeam, ITaskWorker, IWorksiteWorker, PayBasis, PayMode, PlanNodeLevel } from '@chantia/shared';

/** An attachment or an assignment, as a change of rate needs it. */
export interface PaidAssignment {
  id: string;
  organizationId: string;
  workerId: string;
  worksiteId: string;
  /** `null` for an attachment to the worksite itself. */
  taskId: string | null;
  payMode: PayMode;
  rate: number;
}

/** A change of rate, as it is written in the history. */
export interface RateChange {
  payMode: PayMode;
  rate: number;
  /** `YYYY-MM-DD`. */
  effectiveFrom: string;
  reason: string | null;
  changedById: string | null;
}

export const TASK_TEAM_PORT = Symbol('TASK_TEAM_PORT');

/** No tenant in any signature: the Prisma layer scopes them to the caller. */
export interface TaskTeamPort {
  findTask(id: string): Promise<{ worksiteId: string; level: PlanNodeLevel } | null>;
  /** A worker still on the payroll, or `null`. */
  /** The file's pay too: a worker paid by the month is so on every assignment (docs/21). */
  findActiveWorker(id: string): Promise<{ hourlyRate: number | null; payBasis: PayBasis | null; rate: number | null } | null>;
  /** Everybody and everything on the tasks of a worksite, rates included. */
  findTeam(worksiteId: string): Promise<ITaskTeam>;
  isWorkerOnTask(taskId: string, workerId: string): Promise<boolean>;
  /** Assigns, and writes the first line of the rate history with it. */
  addWorker(row: {
    organizationId: string;
    taskId: string;
    workerId: string;
    payMode: PayMode;
    rate: number;
    changedById: string | null;
  }): Promise<ITaskWorker>;
  /** `false` when there was nothing of the caller's to remove. */
  removeWorker(id: string): Promise<boolean>;
  findEquipmentAssignment(id: string): Promise<{ worksiteId: string } | null>;
  isEquipmentOnTask(taskId: string, equipmentAssignmentId: string): Promise<boolean>;
  linkEquipment(
    organizationId: string,
    taskId: string,
    equipmentAssignmentId: string,
  ): Promise<void>;
  unlinkEquipment(id: string): Promise<boolean>;
  isWorkerOnWorksite(worksiteId: string, workerId: string): Promise<boolean>;
  /** Attaches a worker to the worksite itself, on no task. */
  attachWorker(row: {
    organizationId: string;
    worksiteId: string;
    workerId: string;
    payMode: PayMode;
    rate: number;
    changedById: string | null;
  }): Promise<IWorksiteWorker>;
  findTaskWorker(id: string): Promise<PaidAssignment | null>;
  findWorksiteWorker(id: string): Promise<PaidAssignment | null>;
  /** Sets the new rate on the assignment and writes it in the history, at once. */
  changeTaskWorkerRate(assignment: PaidAssignment, change: RateChange): Promise<ITaskWorker>;
  changeWorksiteWorkerRate(assignment: PaidAssignment, change: RateChange): Promise<IWorksiteWorker>;
  /** `false` when there was nothing of the caller's to detach. */
  detachWorker(id: string): Promise<boolean>;
}
