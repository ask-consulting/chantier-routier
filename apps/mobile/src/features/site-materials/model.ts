import { MaterialUnit, type ITaskMaterial } from '@chantia/shared';
import { isUuid } from '@/shared/lib/uuid';

/**
 * What a task plans of one material, as the phone holds it — in memory and on
 * the phone alike: taken field by field (a list of what is kept, never of
 * what is dropped) the moment the API answers. Its unit price and planned
 * cost, sent under `budget:read`, never reach the query's cache.
 */
export interface PlannedMaterial {
  id: string;
  taskId: string;
  materialId: string;
  labels: Readonly<Record<string, string>>;
  label: string | null;
  unit: MaterialUnit;
  quantity: number;
}

export const plannedMaterial = (line: ITaskMaterial): PlannedMaterial => ({
  id: line.id,
  taskId: line.taskId,
  materialId: line.materialId,
  labels: Object.fromEntries(Object.entries(line.labels).filter(([, text]) => typeof text === 'string')),
  label: line.label,
  unit: line.unit,
  quantity: line.quantity,
});

const FIELDS = ['id', 'taskId', 'materialId', 'labels', 'label', 'unit', 'quantity'];

/** Read back from the phone: exactly these fields, or it is not shown. */
export function isPlannedMaterial(value: unknown): value is PlannedMaterial {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const line = value as Record<string, unknown>;
  const labels = line.labels;
  return (
    Object.keys(line).every((key) => FIELDS.includes(key)) &&
    typeof line.id === 'string' &&
    typeof line.taskId === 'string' &&
    typeof line.materialId === 'string' &&
    typeof labels === 'object' &&
    labels !== null &&
    Object.values(labels).every((text) => typeof text === 'string') &&
    (line.label === null || typeof line.label === 'string') &&
    (Object.values(MaterialUnit) as unknown[]).includes(line.unit) &&
    typeof line.quantity === 'number' &&
    Number.isFinite(line.quantity)
  );
}

export const isWorksiteId = isUuid;

/** The organization's own name, else the catalog's in the language, else in French. */
export const nameOf = (line: Pick<PlannedMaterial, 'label' | 'labels'>, locale: string) => line.label ?? line.labels[locale] ?? line.labels.fr ?? Object.values(line.labels)[0] ?? '';

/** By task, in the order given: each task once, its lines under it. */
export function byTask(lines: readonly PlannedMaterial[]): { taskId: string; lines: PlannedMaterial[] }[] {
  const tasks = new Map<string, PlannedMaterial[]>();
  for (const line of lines) {
    tasks.set(line.taskId, [...(tasks.get(line.taskId) ?? []), line]);
  }
  return [...tasks].map(([taskId, of]) => ({ taskId, lines: of }));
}
