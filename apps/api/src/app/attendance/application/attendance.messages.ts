import { IRecordAttendance, IAccessGrant } from '@chantia/shared';

/** Who is asking: what decides which worksites they reach, and whether they may correct. */
export interface Caller {
  id: string;
  grant: IAccessGrant;
  /** Written with a correction: who made it, as the business context can name them. */
  email?: string;
}

export class GetAttendanceDayQuery {
  constructor(
    public readonly caller: Caller,
    public readonly worksiteId: string,
    public readonly date: string,
  ) {}
}

/** A worker's month on one worksite; `withPay` only for a caller who sees pay there. */
export class GetWorkerAttendanceMonthQuery {
  constructor(
    public readonly caller: Caller,
    public readonly worksiteId: string,
    public readonly workerId: string,
    /** `YYYY-MM`. */
    public readonly month: string,
    public readonly withPay: boolean,
  ) {}
}

export class RecordAttendanceCommand {
  constructor(
    public readonly caller: Caller,
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly date: string,
    public readonly workerId: string,
    public readonly data: IRecordAttendance,
    /** Holds `timesheet:correct`: may change a validated day. */
    public readonly mayCorrect: boolean,
  ) {}
}

export class ValidateAttendanceDayCommand {
  constructor(
    public readonly caller: Caller,
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly date: string,
  ) {}
}
