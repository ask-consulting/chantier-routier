import { ApiError, EQUIPMENT_LOG_ERRORS } from '@chantia/shared';

export const REFUSALS = [...(Object.keys(EQUIPMENT_LOG_ERRORS) as (keyof typeof EQUIPMENT_LOG_ERRORS)[]), 'notYours', 'invalid'] as const;
export type LogRefusal = (typeof REFUSALS)[number];

/** A refusal by its code (`EQUIPMENT_LOG_ERRORS`), else by its status: a key the screen says, never the API's words. */
export function refusalOf(error: ApiError): LogRefusal {
  const codes = (error.fields ?? []).map((field) => field.code);
  const known = (Object.keys(EQUIPMENT_LOG_ERRORS) as (keyof typeof EQUIPMENT_LOG_ERRORS)[]).find((name) => codes.includes(EQUIPMENT_LOG_ERRORS[name]));
  if (known) {
    return known;
  }
  return error.status === 403 || error.status === 404 ? 'notYours' : 'invalid';
}

/** What the phone shows of a machine's day: its name, its meter's neighbours, its log — never a price, nor who logged it. */
export interface DayMachine {
  equipmentId: string;
  designation: string;
  fleetNumber: string | null;
  previousMeter: { reading: number; on: string } | null;
  nextMeter: { reading: number; on: string } | null;
  log: DayLog | null;
}

export interface DayLog {
  id: string;
  meterReading: number | null;
  runningHours: number;
  breakdownHours: number;
  tankLiters: number | null;
  stationLiters: number | null;
  note: string | null;
  updatedAt: string;
}
