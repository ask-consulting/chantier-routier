/** The five posts of a worksite's cost (docs/20). */
export enum CostPost {
  LABOR = 'labor',
  MATERIALS = 'materials',
  EQUIPMENT = 'equipment',
  SUBCONTRACTING = 'subcontracting',
  OTHER = 'other',
}

/** Alerts without money: served by the figures route, to whoever holds the block's right. */
export enum FigureAlertKind {
  /** The forecast end passes the planned end, or the planned end passed short of 100 %. In `plan`. */
  LATE = 'late',
  /** A control task whose planned start passed, with no progress. In `plan`. */
  CONTROL_MISSING = 'controlMissing',
  /** A control task whose latest check — the one that holds — is a refusal. In `plan`. */
  CONTROL_REFUSED = 'controlRefused',
  /** More received of a material than the tasks need, in the same unit. In `materials`. */
  OVERCONSUMPTION = 'overconsumption',
}

/** Alerts in money: served by the finances route only, under `budget:read`. */
export enum FinanceAlertKind {
  /** Cost to date above the budget. */
  OVERRUN = 'overrun',
  /** Cost to date at `OVERRUN_WARNING_PERCENT` of the budget or more, not above it. */
  OVERRUN_WARNING = 'overrunWarning',
  /** Share of the budget spent ahead of the progress by more than `DRIFT_POINTS`. */
  DRIFT = 'drift',
}
