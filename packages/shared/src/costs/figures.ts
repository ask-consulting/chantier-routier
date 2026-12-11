import { FigureAlertKind } from '../enums/cost.enums';
import type { MaterialUnit } from '../enums/material.enums';
import type { IFigureAlert, IMaterialFigures, IPlanFigures, ITaskFigure } from '../interfaces/cost-report.interface';
import type { Translations } from '../interfaces/equipment.interface';
import type { IWorksiteTask } from '../interfaces/worksite-plan.interface';
import { rollUpSchedule } from '../planning/schedule';
import { rollUpProgress, summarizePlan } from '../planning/summary';
import { FRAGILE_PROGRESS, isControlMissing, isControlRefused, isLate, overconsumption, taskForecast } from './cost-rules';

/**
 * The figures of a worksite (docs/20), assembled from what the API reads —
 * pure, so the same story is told wherever they are shown. No amount here.
 */

/** The day it is on the site's clock (Africa/Tunis), `YYYY-MM-DD`. */
export function siteToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(now);
}

const later = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a > b ? a : b);
const earlier = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : a < b ? a : b);

/**
 * When a line really started (docs/33 §3.3): its own first fact, or the
 * earliest of the lines under it — a phase starts with its first task.
 * `null`: nothing done yet, or no dated fact (a percentage taken over).
 */
function firstActualStart(line: IWorksiteTask): string | null {
  return line.children.reduce<string | null>((first, child) => earlier(first, firstActualStart(child)), line.actualStart ?? null);
}

/**
 * The plan block: every line with its progress rolled up and its forecast at
 * the current pace; the worksite's progress as the planning screens give it;
 * an alert for each lowest line late, and each control missing.
 */
export function planFigures(tree: readonly IWorksiteTask[], today: string): IPlanFigures {
  const dated = rollUpProgress(rollUpSchedule(tree));
  const tasks: ITaskFigure[] = [];
  const alerts: IFigureAlert[] = [];
  const walk = (lines: readonly IWorksiteTask[], parentId: string | null) => {
    for (const line of lines) {
      // From when it really started; its planned start without a dated fact (docs/33 §3.3).
      const { forecastEnd, fragile } = taskForecast({
        start: firstActualStart(line) ?? line.plannedStart,
        plannedEnd: line.plannedEnd,
        progress: line.progress,
        costToDate: 0,
        budget: null,
        today,
      });
      tasks.push({
        taskId: line.id,
        parentId,
        label: line.label,
        isControl: line.isControl,
        progress: line.progress,
        plannedStart: line.plannedStart,
        plannedEnd: line.plannedEnd,
        forecastEnd,
        fragile,
      });
      if (line.children.length === 0) {
        if (isLate({ plannedEnd: line.plannedEnd, forecastEnd, progress: line.progress }, today)) {
          alerts.push({ kind: FigureAlertKind.LATE, taskId: line.id, materialId: null, label: line.label });
        }
        // The latest check holds: refused, it is said as such — not as a control still to make.
        if (isControlRefused(line)) {
          alerts.push({ kind: FigureAlertKind.CONTROL_REFUSED, taskId: line.id, materialId: null, label: line.label });
        } else if (isControlMissing(line, today)) {
          alerts.push({ kind: FigureAlertKind.CONTROL_MISSING, taskId: line.id, materialId: null, label: line.label });
        }
      }
      walk(line.children, line.id);
    }
  };
  walk(dated, null);
  const { progress } = summarizePlan(tree, today);
  const tops = tasks.filter((task) => task.parentId === null);
  return {
    progress,
    plannedEnd: tops.reduce<string | null>((end, task) => later(end, task.plannedEnd), null),
    forecastEnd: tops.reduce<string | null>((end, task) => later(end, task.forecastEnd), null),
    fragile: progress < FRAGILE_PROGRESS,
    tasks,
    alerts,
  };
}

/** What was received of a material, in one unit. */
export interface ReceivedMaterial {
  materialId: string;
  labels: Translations;
  label: string | null;
  unit: MaterialUnit;
  quantity: number;
}

/** What the tasks need of a material, in its catalog unit. */
export interface NeededMaterial {
  materialId: string;
  labels: Translations;
  label: string | null;
  unit: MaterialUnit;
  quantity: number;
}

/** A stable order: the organization's own label, or the catalog's French one. */
const nameOf = (material: { label: string | null; labels: Translations }): string => material.label ?? material.labels['fr'] ?? '';

/**
 * The materials block: one line per material and unit received, summed;
 * compared with the tasks' needs only in the needs' unit. A material needed
 * and not received yet has its line, at 0 received.
 */
export function materialFigures(received: readonly ReceivedMaterial[], needed: readonly NeededMaterial[]): IMaterialFigures {
  const needs = new Map<string, NeededMaterial>();
  for (const need of needed) {
    const known = needs.get(need.materialId);
    needs.set(need.materialId, known ? { ...known, quantity: known.quantity + need.quantity } : { ...need });
  }
  const lines = new Map<string, ReceivedMaterial>();
  for (const line of received) {
    const key = `${line.materialId}|${line.unit}`;
    const known = lines.get(key);
    lines.set(key, known ? { ...known, quantity: known.quantity + line.quantity } : { ...line });
  }
  for (const need of needs.values()) {
    if (![...lines.values()].some((line) => line.materialId === need.materialId)) {
      lines.set(`${need.materialId}|${need.unit}`, { materialId: need.materialId, labels: need.labels, label: need.label, unit: need.unit, quantity: 0 });
    }
  }
  const materials = [...lines.values()]
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || a.unit.localeCompare(b.unit))
    .map((line) => {
      const need = needs.get(line.materialId) ?? null;
      const neededQuantity = need === null ? null : Math.round(need.quantity * 1000) / 1000;
      const received = Math.round(line.quantity * 1000) / 1000;
      const compared = overconsumption({ received, unit: line.unit, needed: neededQuantity, neededUnit: need?.unit ?? null });
      return {
        materialId: line.materialId,
        labels: line.labels,
        label: line.label,
        unit: line.unit,
        received,
        needed: neededQuantity,
        neededUnit: need?.unit ?? null,
        ...compared,
      };
    });
  return {
    materials,
    alerts: materials
      .filter((line) => line.overconsumed)
      .map((line) => ({ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: line.materialId, label: line.label })),
  };
}
