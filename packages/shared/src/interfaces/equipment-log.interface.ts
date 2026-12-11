/**
 * The day's log of a machine on a worksite (docs/30): its hour meter at
 * night, the hours it ran and stood broken, the fuel it was given — from the
 * worksite's tank or at a station, each fill with its source — a note.
 * One per machine and per day, kept by the worksite it was assigned to that
 * day. **Never a price**: the phone keeps no amount, and fuel cost comes
 * later, on the web, behind `budget:read`.
 */

/** The bounds of a log (docs/30 §3), shared by the API's DTO and the phone's check before sending. */
export const EQUIPMENT_LOG_LIMITS = {
  /** Running plus breakdown hours, at most: a day has no more. */
  hoursPerDay: 24,
  /** Hours count by quarters: `hours × 4` is a whole number. */
  hoursPerUnit: 4,
  /** The hour meter, in hours, one decimal. */
  meterDecimals: 1,
  /** The meter's most, beyond which it is a typing slip. */
  meterMax: 1_000_000,
  /** Fuel given to the machine in a day, in litres, one decimal: the fleet's largest tank — for each source, and for both together. */
  fuelMax: 2000,
  fuelDecimals: 1,
  /** How many days back a log is made, on Tunis's clock — today being day 0: the offline queue's life. */
  daysBack: 7,
  /** The note's length, at most. */
  noteMax: 200,
  /** The longest period `GET /worksites/:id/equipment-logs` reads, in days. */
  periodMaxDays: 92,
} as const;

/** What the hour meter said, and on which day — of any worksite, its name unsaid. */
export interface IMeterReading {
  reading: number;
  /** `YYYY-MM-DD`. */
  on: string;
}

/**
 * `POST /equipment-logs`: idempotent by `clientId`, unique within the
 * organization, and the print of the body as received — 201 the first time,
 * 200 and the same log when it comes again after a cut; another body under
 * that key is `clientIdTaken`.
 */
export interface ICreateEquipmentLog {
  /** UUID v4: the key of the phone's queue. */
  clientId: string;
  worksiteId: string;
  equipmentId: string;
  /** `YYYY-MM-DD`, the site's day: today in Tunis, or one of the `daysBack` days before. */
  date: string;
  /** Null: the machine has no meter, or it was not read. No meter bound then. */
  meterReading: number | null;
  runningHours: number;
  breakdownHours: number;
  /** Litres taken from the worksite's tank that day; null: none (docs/30 §11.2). */
  tankLiters: number | null;
  /** Litres taken at a station that day; null: none. Their money is the `fuel` expense that names the machine. */
  stationLiters: number | null;
  note: string | null;
}

/**
 * `PATCH /equipment-logs/:id`, online only: the values and the note — never
 * the machine, the day nor the worksite (a log under the wrong day is deleted,
 * then made again). The meter bounds are checked again.
 */
export interface IUpdateEquipmentLog {
  meterReading: number | null;
  runningHours: number;
  breakdownHours: number;
  tankLiters: number | null;
  stationLiters: number | null;
  note: string | null;
  /** The `updatedAt` read: another change in between is `form.errors.stale`. */
  expectedUpdatedAt: string;
}

/** `DELETE /equipment-logs/:id`, online only. */
export interface IDeleteEquipmentLog {
  expectedUpdatedAt: string;
}

/** A log as read. */
export interface IEquipmentLog {
  id: string;
  worksiteId: string;
  equipmentId: string;
  date: string;
  meterReading: number | null;
  runningHours: number;
  breakdownHours: number;
  tankLiters: number | null;
  stationLiters: number | null;
  note: string | null;
  /** « Prénom N. », never the id. */
  byLabel: string;
  /** The day was brought back to Tunis's: the phone's clock ran a day ahead. */
  clockAdjusted: boolean;
  updatedAt: string;
}

/**
 * One machine of `GET /worksites/:id/equipment-day?date=`: assigned to the
 * worksite that day. Its designation and fleet number only — no price, no
 * acquisition, no supplier: an explicit projection, never the machine.
 */
export interface IEquipmentDayMachine {
  equipmentId: string;
  designation: string;
  fleetNumber: string | null;
  /** The last meter read before that day, any worksite: the lower bound. */
  previousMeter: IMeterReading | null;
  /** The first meter read after that day, any worksite: the upper bound of a past day's log. */
  nextMeter: IMeterReading | null;
  log: IEquipmentLog | null;
}

/** `GET /worksites/:id/equipment-day?date=`. */
export interface IEquipmentDay {
  date: string;
  machines: IEquipmentDayMachine[];
}

/** The codes the log routes answer with, in `errors[].code` — and the phone's check before sending. All final on the phone. */
export const EQUIPMENT_LOG_ERRORS = {
  /** 400, on `runningHours`: running and breakdown above a day. */
  hoursOverDay: 'equipmentLog.errors.hoursOverDay',
  /** 400, on the field: below zero, or not by quarters. */
  hoursInvalid: 'equipmentLog.errors.hoursInvalid',
  /** 400, on `meterReading`: below zero, above `meterMax`, or more than one decimal. */
  meterInvalid: 'equipmentLog.errors.meterInvalid',
  /** 400, on `meterReading`: below the previous reading, or above the next. `params: { previous, on }` or `{ next, on }`. */
  meterBackwards: 'equipmentLog.errors.meterBackwards',
  /** 400, on `meterReading`: more than 24 h a day from a neighbour. `params: { previous, on }` or `{ next, on }`. */
  meterJump: 'equipmentLog.errors.meterJump',
  /** 400, on `tankLiters` or `stationLiters`: below zero, above `fuelMax`, or more than one decimal. */
  fuelOutOfRange: 'equipmentLog.errors.fuelOutOfRange',
  /** 400, on `stationLiters`: the tank's and the station's litres together above `fuelMax`. `params: { max }`. */
  fuelOverDay: 'equipmentLog.errors.fuelOverDay',
  /** 400, on `note`: longer than `noteMax`. */
  noteTooLong: 'equipmentLog.errors.noteTooLong',
  /** 400, on `date`: not a day — « 2026-02-30 », or not written `YYYY-MM-DD`. */
  dayInvalid: 'equipmentLog.errors.dayInvalid',
  /** 400, on `date`: a day to come, past the one day the phone's clock may run ahead. */
  dayInFuture: 'equipmentLog.errors.dayInFuture',
  /** 400, on `date`: more than `daysBack` days back. */
  dayTooOld: 'equipmentLog.errors.dayTooOld',
  /** 409: the machine is not assigned to that worksite that day. */
  notAssigned: 'equipmentLog.errors.notAssigned',
  /** 409: the machine has its log that day, under another key — `@@unique([equipmentId, date])` decides. `params: { byLabel }`. */
  alreadyLogged: 'equipmentLog.errors.alreadyLogged',
  /** 409: the key was used for another body. */
  clientIdTaken: 'equipmentLog.errors.clientIdTaken',
} as const;

export type EquipmentLogError = (typeof EQUIPMENT_LOG_ERRORS)[keyof typeof EQUIPMENT_LOG_ERRORS];
