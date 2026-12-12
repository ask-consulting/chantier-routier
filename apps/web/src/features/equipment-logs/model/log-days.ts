import { litersPerHour, meterGaps, type IEquipmentLog, type IEquipmentPeriodMachine } from '@chantia/shared';

/** The first and last day of a `YYYY-MM` month. */
export function monthBounds(month: string): { from: string; to: string } {
  const [year, index] = month.split('-').map(Number) as [number, number];
  // Day 0 of the month after: this one's last.
  return { from: `${month}-01`, to: new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10) };
}

const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** A day to show: its log — and the meter against the hours logged — or no log on a day the machine was there. */
export interface LogDay {
  date: string;
  log: IEquipmentLog | null;
  /** Null: nothing to compare with, or no meter read that day. */
  gap: number | null;
}

/**
 * The days of one machine, in order: each day logged, and each day gone by —
 * before `today` — when it was assigned here without a log. Today may still be
 * logged, and a day away from the worksite is not a log missing: neither is said.
 */
export function logDays({ stays, logs, previousMeter }: IEquipmentPeriodMachine, today: string): LogDay[] {
  const gaps = meterGaps(logs, previousMeter);
  const days = new Map<string, LogDay>(logs.map((log) => [log.date, { date: log.date, log, gap: gaps.get(log.date) ?? null }]));
  for (const stay of stays) {
    for (let date = stay.from; date <= stay.to && date < today; date = dayAfter(date)) {
      if (!days.has(date)) {
        days.set(date, { date, log: null, gap: null });
      }
    }
  }
  return [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export interface LogSummary {
  runningHours: number | null;
  breakdownHours: number | null;
  tankLiters: number | null;
  stationLiters: number | null;
  litersPerHour: number | null;
}

/** What was noted, added up — null when nothing was: a dash, never 0. */
const total = (values: (number | null)[]): number | null => {
  const noted = values.filter((value): value is number => value !== null);
  return noted.length === 0 ? null : noted.reduce((sum, value) => sum + value, 0);
};

export function logSummary(logs: readonly IEquipmentLog[]): LogSummary {
  return {
    runningHours: total(logs.map((log) => log.runningHours)),
    breakdownHours: total(logs.map((log) => log.breakdownHours)),
    tankLiters: total(logs.map((log) => log.tankLiters)),
    stationLiters: total(logs.map((log) => log.stationLiters)),
    litersPerHour: litersPerHour(logs),
  };
}
