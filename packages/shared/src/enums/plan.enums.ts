/** The families of worksites a plan can be written for. */
export enum WorksiteKind {
  BUILDING = 'building',
  ROADS = 'roads',
  NETWORKS = 'networks',
  EARTHWORKS = 'earthworks',
  OTHER = 'other',
}

/** The three levels of a project plan, from the widest to the finest. */
export enum PlanNodeLevel {
  PHASE = 'phase',
  TASK = 'task',
  SUBTASK = 'subtask',
}

/** French, Arabic, and Tunisian in Arabic (`aeb`) and in Latin letters. */
export const PLAN_LABEL_LOCALES = ['fr', 'ar', 'aeb', 'aeb-Latn'];

/**
 * How a worker is paid on one task or worksite: for the whole task, by the
 * day, by the hour — or by the month, which only a worker paid by the month
 * on their file takes, everywhere (docs/21).
 */
export enum PayMode {
  TASK = 'task',
  DAY = 'day',
  HOUR = 'hour',
  MONTH = 'month',
}

/**
 * How a worker is paid, on their file (docs/21, « Mode de paie »): by the
 * hour, the day or the month. A worker paid by the month is so for the
 * company, never for one worksite: their attachments and assignments take
 * the month too (`PayMode.MONTH`), and the lump sum never applies to them.
 */
export enum PayBasis {
  HOUR = 'hour',
  DAY = 'day',
  MONTH = 'month',
}

/** Why a worker is absent a day, set where « absent » is already recorded (docs/21). */
export enum AbsenceKind {
  PAID_LEAVE = 'paid_leave',
  UNPAID_LEAVE = 'unpaid_leave',
  UNJUSTIFIED = 'unjustified',
}

/** A whole day, or half of one — a half may go with half a day present. */
export enum AbsencePart {
  FULL = 'full',
  HALF = 'half',
}

/**
 * A salary changed within a month (docs/21): the old one to the eve of the
 * change and the new one from it, on 26 days (`prorata`, by default); or the
 * new one on the whole month it takes effect (`wholeMonth`). Frozen with the
 * month when it closes.
 */
export enum SalaryChangeRule {
  PRORATA = 'prorata',
  WHOLE_MONTH = 'wholeMonth',
}

/**
 * What a change of rate is about: the worker's own rate (their file), their
 * attachment to a worksite, or their assignment to a task.
 */
export enum RateChangeScope {
  WORKER = 'worker',
  WORKSITE = 'worksite',
  TASK = 'task',
}
