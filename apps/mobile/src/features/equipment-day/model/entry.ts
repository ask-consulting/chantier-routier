import { EQUIPMENT_LOG_LIMITS, equipmentLogProblems, type IEquipmentLogProblem, type IMeterReading } from '@chantia/shared';
import { formatQuantity } from '@/features/deliveries/model/delivery';

/** What the queue holds of a machine's meter: its readings not yet sent. */
interface Queued {
  equipmentId: string;
  date: string;
  meterReading: number | null;
  refused?: unknown;
}

/**
 * The meter's neighbours of a day: the API's, or closer, a reading still
 * waiting in the queue — logs entered day after day without network are
 * bounded by one another, as the API will bound them on arrival.
 */
export function neighboursOf(
  machine: { equipmentId: string; previousMeter: IMeterReading | null; nextMeter: IMeterReading | null },
  queue: readonly Queued[],
  date: string,
): { previous: IMeterReading | null; next: IMeterReading | null } {
  let previous = machine.previousMeter;
  let next = machine.nextMeter;
  for (const entry of queue) {
    if (entry.equipmentId !== machine.equipmentId || entry.refused !== undefined || entry.meterReading === null) {
      continue;
    }
    const reading = { reading: entry.meterReading, on: entry.date };
    if (entry.date < date && (previous === null || entry.date >= previous.on)) {
      previous = reading;
    } else if (entry.date > date && (next === null || entry.date <= next.on)) {
      next = reading;
    }
  }
  return { previous, next };
}

/** A number as typed on site: « 7 », « 7,5 », « 4 512,5 » — spaces and a decimal comma taken; empty is none. */
export function numberOf(typed: string): number | null | 'invalid' {
  const normalised = typed.replace(/[\s  ]/g, '').replace(',', '.');
  if (normalised === '') {
    return null;
  }
  return /^\d+(\.\d+)?$/.test(normalised) ? Number(normalised) : 'invalid';
}

export interface Typed {
  meter: string;
  running: string;
  breakdown: string;
  tank: string;
  station: string;
  note: string;
}

export type Checked =
  | { ok: true; values: { meterReading: number | null; runningHours: number; breakdownHours: number; tankLiters: number | null; stationLiters: number | null; note: string | null } }
  | { ok: false; problems: IEquipmentLogProblem[] };

/**
 * The entry checked as the API will (docs/30 §3), with shared's very bounds:
 * the site manager corrects on the spot. Hours left empty are none; a meter
 * or a fuel source left empty is not read: each fill says its source, the
 * tank's or the station's (docs/30 §11.2), and both together keep within the day's bound.
 */
export function checkEntry(typed: Typed, date: string, now: Date, neighbours: { previous: IMeterReading | null; next: IMeterReading | null }): Checked {
  const meter = numberOf(typed.meter);
  const running = numberOf(typed.running);
  const breakdown = numberOf(typed.breakdown);
  const tank = numberOf(typed.tank);
  const station = numberOf(typed.station);
  const values = {
    meterReading: meter === 'invalid' ? -1 : meter,
    runningHours: running === 'invalid' ? -1 : (running ?? 0),
    breakdownHours: breakdown === 'invalid' ? -1 : (breakdown ?? 0),
    tankLiters: tank === 'invalid' ? -1 : tank,
    stationLiters: station === 'invalid' ? -1 : station,
    note: typed.note.trim() === '' ? null : typed.note.trim(),
  };
  const problems = equipmentLogProblems({ date, ...values }, now, neighbours);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, values };
}

/** The bounds as the texts say them, from shared's very limits: a bound changed there changes the words. */
export const limitsSaid = (): Record<'hours' | 'fuel' | 'note' | 'days', string | number> => ({
  hours: EQUIPMENT_LOG_LIMITS.hoursPerDay,
  fuel: formatQuantity(EQUIPMENT_LOG_LIMITS.fuelMax),
  note: EQUIPMENT_LOG_LIMITS.noteMax,
  days: EQUIPMENT_LOG_LIMITS.daysBack,
});
