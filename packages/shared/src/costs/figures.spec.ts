import { ControlResult } from '../enums/control.enums';
import { describe, expect, it } from 'vitest';
import { FigureAlertKind } from '../enums/cost.enums';
import { MaterialUnit } from '../enums/material.enums';
import { PlanNodeLevel } from '../enums/plan.enums';
import type { IWorksiteTask } from '../interfaces/worksite-plan.interface';
import { moneyKeysIn } from './cost-rules';
import { materialFigures, planFigures, siteToday } from './figures';

const line = (id: string, over: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.TASK,
  label: id,
  isControl: false,
  plannedStart: '2026-12-01',
  plannedEnd: '2026-12-20',
  progress: 0,
  children: [],
  ...over,
});

describe('the plan block', () => {
  const tree = [
    line('phase', {
      level: PlanNodeLevel.PHASE,
      children: [
        line('slow', { progress: 40 }),
        line('done', { plannedEnd: '2026-12-05', progress: 100 }),
        line('check', { isControl: true, plannedStart: '2026-12-03', plannedEnd: '2026-12-04' }),
      ],
    }),
  ];
  const figures = planFigures(tree, '2026-12-10');

  it('gives every line, its parent, its rolled-up progress and its forecast', () => {
    expect(figures.tasks.map((task) => [task.taskId, task.parentId])).toEqual([
      ['phase', null],
      ['slow', 'phase'],
      ['done', 'phase'],
      ['check', 'phase'],
    ]);
    // 10 days for 40 %: 25 days, ending on the 25th.
    expect(figures.tasks.find((task) => task.taskId === 'slow')).toMatchObject({ progress: 40, forecastEnd: '2026-12-25', fragile: false });
    expect(figures.progress).toBeGreaterThan(0);
    expect(figures.plannedEnd).toBe('2026-12-20');
  });

  it('raises late on the slow line and the control left behind, a missing control on it — none on the finished one', () => {
    expect(figures.alerts).toEqual([
      { kind: FigureAlertKind.LATE, taskId: 'slow', materialId: null, label: 'slow' },
      { kind: FigureAlertKind.LATE, taskId: 'check', materialId: null, label: 'check' },
      { kind: FigureAlertKind.CONTROL_MISSING, taskId: 'check', materialId: null, label: 'check' },
    ]);
  });

  it('says a control refused at its latest check as refused — not as missing — and nothing once accepted after', () => {
    const check = (result: ControlResult, progress: number) =>
      line('check', { isControl: true, plannedStart: '2026-12-03', plannedEnd: '2026-12-20', progress, lastCheck: { result, checkedAt: '2026-12-08T09:00:00Z', checkedByLabel: 'Sami', comment: null, photoCount: 1, clockAdjusted: false } });
    expect(planFigures([check(ControlResult.REFUSED, 0)], '2026-12-10').alerts).toEqual([
      { kind: FigureAlertKind.CONTROL_REFUSED, taskId: 'check', materialId: null, label: 'check' },
    ]);
    expect(planFigures([check(ControlResult.ACCEPTED, 100)], '2026-12-10').alerts).toEqual([]);
    // A line that is no control raises nothing from a check.
    expect(planFigures([{ ...check(ControlResult.REFUSED, 50), isControl: false }], '2026-12-10').alerts).toEqual([]);
  });

  it('is empty for a worksite with no plan', () => {
    expect(planFigures([], '2026-12-10')).toEqual({ progress: 0, plannedEnd: null, forecastEnd: null, fragile: true, tasks: [], alerts: [] });
  });

  it('names no money', () => {
    expect(moneyKeysIn(figures)).toEqual([]);
  });
});

describe('the materials block', () => {
  const gravel = { materialId: 'g', labels: { fr: 'Grave' }, label: null, unit: MaterialUnit.TONNE };

  it('sums what was received per unit, against the needs in the catalog unit — 42 t for 35 t is too much', () => {
    const figures = materialFigures(
      [
        { ...gravel, quantity: 30 },
        { ...gravel, quantity: 12 },
        { ...gravel, unit: MaterialUnit.CUBIC_METRE, quantity: 5 },
      ],
      [
        { ...gravel, quantity: 20 },
        { ...gravel, quantity: 15 },
      ],
    );
    expect(figures.materials).toEqual([
      { materialId: 'g', labels: { fr: 'Grave' }, label: null, unit: MaterialUnit.CUBIC_METRE, received: 5, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: false, overconsumed: false },
      { materialId: 'g', labels: { fr: 'Grave' }, label: null, unit: MaterialUnit.TONNE, received: 42, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: true, overconsumed: true },
    ]);
    expect(figures.alerts).toEqual([{ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: 'g', label: null }]);
  });

  it('shows a material needed and not received yet, and one received that no task needs', () => {
    const figures = materialFigures([{ materialId: 's', labels: {}, label: 'Sable maison', unit: MaterialUnit.TONNE, quantity: 3 }], [{ ...gravel, quantity: 10 }]);
    expect(figures.materials.map((material) => [material.materialId, material.received, material.needed])).toEqual([
      ['g', 0, 10],
      ['s', 3, null],
    ]);
    expect(figures.alerts).toEqual([]);
  });
});

describe('the day on the site', () => {
  it('is Tunis’s', () => {
    expect(siteToday(new Date('2026-12-05T23:30:00Z'))).toBe('2026-12-06');
  });
});
