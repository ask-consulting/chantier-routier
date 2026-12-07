import { CONSUMPTION_PERIOD_MAX_DAYS, TASK_PATH_SEPARATOR, translated, type IMaterialConsumption, type IWorksiteTask, type MaterialUnit } from '@chantia/shared';
import { ALL_READY } from '@/shared/config/readiness';

/**
 * What a site used, read on the web (docs/25): its routes come with the back's
 * PR 1 (#371). Until they are served on dev, the card is not shown.
 */
export const CONSUMPTION_READY: boolean = ALL_READY || false;

/** `YYYY-MM-DD` moved by whole days, on the calendar alone. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both counted. */
export function daysIn(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** The last week, today included: what the card opens on. */
export function lastWeek(today: string): { from: string; to: string } {
  return { from: addDays(today, -6), to: today };
}

export type PeriodRefusal = 'order' | 'future' | 'tooLong';

/** Why a period is not asked of the API: one in the wrong order, to come, or past the 31 days the route reads. */
export function periodRefusal(from: string, to: string, today: string): PeriodRefusal | null {
  if (from > to) {
    return 'order';
  }
  if (to > today) {
    return 'future';
  }
  return daysIn(from, to) > CONSUMPTION_PERIOD_MAX_DAYS ? 'tooLong' : null;
}

/** A lowest line of the planning, named with those above it: what a consumption is recorded on. */
export function lowestTasks(tasks: readonly IWorksiteTask[], above: readonly string[] = []): { id: string; label: string }[] {
  return tasks.flatMap((task) => {
    const path = [...above, task.label];
    return task.children.length === 0 ? [{ id: task.id, label: path.join(TASK_PATH_SEPARATOR) }] : lowestTasks(task.children, path);
  });
}

/** What a line's material is called: the organization's own name, or the catalog's in the reader's language. */
export function materialName(line: Pick<IMaterialConsumption, 'label' | 'labels' | 'materialId'>, locale: string): string {
  return line.label ?? translated(line.labels, locale, line.materialId);
}

export interface ConsumptionTotal {
  materialId: string;
  name: string;
  unit: MaterialUnit;
  quantity: number;
}

/**
 * What was used, material by material, in its own unit — the lines cancelled
 * or replaced left out (docs/25 §5). Summed in thousandths, so that 0.1 + 0.2
 * says 0.3.
 */
export function totals(lines: readonly IMaterialConsumption[], locale: string): ConsumptionTotal[] {
  const byMaterial = new Map<string, ConsumptionTotal & { thousandths: number }>();
  for (const line of lines) {
    if (line.cancelledAt !== null) {
      continue;
    }
    const key = `${line.materialId}:${line.unit}`;
    const total = byMaterial.get(key) ?? { materialId: line.materialId, name: materialName(line, locale), unit: line.unit, quantity: 0, thousandths: 0 };
    total.thousandths += Math.round(line.quantity * 1000);
    byMaterial.set(key, total);
  }
  return [...byMaterial.values()]
    .map(({ thousandths, ...total }) => ({ ...total, quantity: thousandths / 1000 }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}
