import { PayMode, PlanNodeLevel } from '../enums/plan.enums';
import type { ILastControlCheck } from './control-check.interface';

/** One line of a worksite's planning. A line with children takes their dates. */
export interface IWorksiteTask {
  id: string;
  level: PlanNodeLevel;
  label: string;
  isControl: boolean;
  plannedStart: string | null;
  plannedEnd: string | null;
  /** 0 to 100. Entered on the lowest lines, calculated on the others. */
  progress: number;
  /**
   * The line is linked to contract items: its progress comes from the
   * quantities recorded, and is not entered by hand. Absent otherwise.
   */
  progressFromQuantities?: boolean;
  /** A control line's latest check, `null` while none was made. Absent on a line that is not a control. */
  lastCheck?: ILastControlCheck | null;
  children: IWorksiteTask[];
}

export interface IWorksitePlan {
  tasks: IWorksiteTask[];
}

/** Names exactly one source: a reference plan or one of the organization's. */
export interface IInitializeWorksitePlan {
  templateId?: string;
  organizationPlanId?: string;
  /** The language to copy reference labels in. French by default. */
  locale?: string;
}

export interface IUpdateWorksiteTask {
  plannedStart: string;
  plannedEnd: string;
}

export interface IUpdateTaskProgress {
  /** 0 to 100, on a lowest line. */
  progress: number;
  /**
   * The progress read before the change. Sent, and no longer the line's:
   * 409 `progressChanged`, to read again — what a phone sending from its
   * offline queue needs. Left out, the change is made as before.
   */
  previousProgress?: number;
}

/** The codes of the progress's refusals. */
export const PROGRESS_ERRORS = {
  /** 409: the progress changed since it was read. */
  progressChanged: 'planning.errors.progressChanged',
  /** 400: a control line takes its progress from its checks only. */
  controlByCheck: 'planning.errors.controlByCheck',
} as const;

/** How a worksite is doing, in one word: what the cards and the badges show. */
export type WorksiteHealth = 'late' | 'control' | 'ok';

export interface IMyWorksitePhase {
  label: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  progress: number;
}

export interface IMyWorksiteStep {
  label: string;
  plannedStart: string | null;
  isControl: boolean;
}

/** A worksite as « mes chantiers » shows it, its figures calculated from its planning. */
export interface IMyWorksite {
  id: string;
  code: string;
  name: string;
  client: string | null;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  health: WorksiteHealth;
  progress: number;
  /** Where the planning says it should be today. */
  plannedProgress: number;
  /** Days since the oldest unfinished line should have ended. `0` when none is overdue. */
  delayDays: number;
  phases: IMyWorksitePhase[];
  /** The next lines to do, the earliest first. */
  nextSteps: IMyWorksiteStep[];
  memberCount: number;
}

/**
 * Somebody whose access covers the worksite, with the profile they hold on it.
 * `allWorksites`: covered because the access spans every worksite — such a
 * member is not added or removed from one worksite's team.
 */
export interface IWorksiteMember {
  userId: string;
  firstName: string;
  lastName: string;
  /** Absent for an outside party reading the team: the name of the profile is all it sees. */
  profileId?: string;
  profileName: string;
  allWorksites: boolean;
}

/** The team of one worksite: who, with which profile. Members on every worksite are left as they are. */
export interface IUpdateWorksiteMembers {
  members: { userId: string; profileId: string }[];
}

/** A worker on a task. `rate` is withheld from whoever cannot read budgets. */
export interface ITaskWorker {
  id: string;
  taskId: string;
  workerId: string;
  workerName: string;
  qualification: string | null;
  payMode: PayMode;
  /** In the currency's smallest unit: per hour, per day, or for the whole task. */
  rate?: number;
}

/** A machine booked on the worksite, put on one of its tasks. */
export interface ITaskEquipment {
  id: string;
  taskId: string;
  equipmentAssignmentId: string;
  designation: string;
  startDate: string;
  endDate: string;
}

/** Everybody and everything on the tasks of one worksite. */
/**
 * A worker attached to the worksite itself, on no task — the guard, the
 * driver. Their days are costed on the worksite as general costs. `rate` is
 * withheld from whoever cannot read budgets.
 */
export interface IWorksiteWorker {
  id: string;
  worksiteId: string;
  workerId: string;
  workerName: string;
  qualification: string | null;
  /** By the day or the hour only: a lump sum needs a task. */
  payMode: PayMode;
  rate?: number;
}

export interface IAttachWorksiteWorker {
  workerId: string;
  payMode: PayMode;
  /** The worker's rate by default. */
  rate?: number;
}

export interface ITaskTeam {
  workers: ITaskWorker[];
  equipment: ITaskEquipment[];
  /** The workers attached to the worksite on no task. */
  crew: IWorksiteWorker[];
}

export interface IAssignTaskWorker {
  workerId: string;
  payMode: PayMode;
  /** Required by the task; by the hour or the day, the worker's rate by default. */
  rate?: number;
}

export interface ILinkTaskEquipment {
  equipmentAssignmentId: string;
}
