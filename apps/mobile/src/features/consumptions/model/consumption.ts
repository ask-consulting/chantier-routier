import {
  ApiError,
  CONSUMPTION_DAYS_BACK,
  CONSUMPTION_ERRORS,
  CONSUMPTION_QUANTITY_MAX,
  type IMaterialCategory,
  type IOwnMaterial,
  type ITaskMaterial,
  type MaterialUnit,
  type Translations,
} from '@chantia/shared';
import { parseQuantity } from '@/features/deliveries/model/delivery';
import { dayBefore } from '@/features/quantities/model/quantity';

/** A material the entry offers: its names, its unit, what the task plans of it — a quantity, never a price. */
export interface MaterialChoice {
  materialId: string;
  labels: Translations;
  label: string | null;
  unit: MaterialUnit;
  /** What the task plans of it, in its unit; `null` when it is not planned there. */
  planned: number | null;
}

/** The organization's own name, else the catalog's in the language, else in French. */
export const materialName = (choice: Pick<MaterialChoice, 'label' | 'labels'>, locale: string) =>
  choice.label ?? choice.labels[locale] ?? choice.labels.fr ?? Object.values(choice.labels)[0] ?? '';

/**
 * The task's planned materials first, in their order, then every other the
 * organization may use — each once. Only what the entry needs is taken: a
 * price read with a need (`unitPrice`, `plannedCost`) goes no further.
 */
export function choicesOf(taskId: string, needs: readonly ITaskMaterial[], catalog: readonly IMaterialCategory[], own: readonly IOwnMaterial[]): MaterialChoice[] {
  const planned = needs
    .filter((need) => need.taskId === taskId)
    .map((need): MaterialChoice => ({ materialId: need.materialId, labels: need.labels, label: need.label, unit: need.unit, planned: need.quantity }));
  const seen = new Set(planned.map((choice) => choice.materialId));
  const others = [
    ...catalog.flatMap((category) => category.materials.map((material): MaterialChoice => ({ materialId: material.id, labels: material.labels, label: null, unit: material.unit, planned: null }))),
    ...own.map((material): MaterialChoice => ({ materialId: material.id, labels: {}, label: material.label, unit: material.unit, planned: null })),
  ].filter((choice) => !seen.has(choice.materialId) && seen.add(choice.materialId));
  return [...planned, ...others];
}

/** The quantity typed, as the API takes it: above zero, three decimals at most, under the ceiling. */
export function quantityOf(typed: string): number | null {
  const quantity = parseQuantity(typed);
  return quantity === null || quantity > CONSUMPTION_QUANTITY_MAX ? null : quantity;
}

/** Today on the site, then the days before it the API still takes — the most recent first. */
export function daysOffered(today: string): string[] {
  const days = [today];
  while (days.length <= CONSUMPTION_DAYS_BACK) {
    days.push(dayBefore(days[days.length - 1]!));
  }
  return days;
}

export const REFUSALS = ['notYours', 'taskHasChildren', 'worksiteCompleted', 'materialUnknown', 'usedOnOutOfRange', 'alreadyCancelled', 'clientIdTaken', 'invalid'] as const;
export type ConsumptionRefusal = (typeof REFUSALS)[number];

/** A refusal by its code (`CONSUMPTION_ERRORS`), else by its status: a key the screen says, never the API's words. */
export function refusalOf(error: ApiError): ConsumptionRefusal {
  const codes = (error.fields ?? []).map((field) => field.code);
  const known = (Object.keys(CONSUMPTION_ERRORS) as (keyof typeof CONSUMPTION_ERRORS)[]).find((name) => codes.includes(CONSUMPTION_ERRORS[name]));
  if (known) {
    return known;
  }
  return error.status === 403 || error.status === 404 ? 'notYours' : 'invalid';
}
