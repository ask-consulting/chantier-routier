import { describe, expect, it } from 'vitest';
import { PlanNodeLevel } from '../enums/plan.enums';
import type { IWorksiteTask } from '../interfaces/worksite-plan.interface';
import { TASK_PATH_SEPARATOR, taskOptions } from './task-options';

const line = (id: string, label: string, children: IWorksiteTask[] = []): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.TASK,
  label,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children,
});

describe('taskOptions', () => {
  it('lays the plan flat in its order, a parent before its children, each named with those above it', () => {
    const plan = [line('a', 'Terrassement', [line('b', 'Déblais', [line('c', 'Purge')]), line('d', 'Remblais')]), line('e', 'Chaussée')];
    expect(taskOptions(plan)).toEqual([
      { id: 'a', label: 'Terrassement' },
      { id: 'b', label: 'Terrassement › Déblais' },
      { id: 'c', label: 'Terrassement › Déblais › Purge' },
      { id: 'd', label: 'Terrassement › Remblais' },
      { id: 'e', label: 'Chaussée' },
    ]);
  });

  it('separates by « › » (U+203A) with a space on each side — the same on the web and the phone', () => {
    expect(TASK_PATH_SEPARATOR).toBe(' › ');
    expect(taskOptions([line('a', 'A', [line('b', 'B')])])[1]!.label).toBe('A › B');
  });

  it('gives nothing for an empty plan, and starts under the lines it is given', () => {
    expect(taskOptions([])).toEqual([]);
    expect(taskOptions([line('b', 'Déblais')], ['Terrassement'])).toEqual([{ id: 'b', label: 'Terrassement › Déblais' }]);
  });
});
