import type { IWorksiteTask } from '../interfaces/worksite-plan.interface';

/** A line of the plan to put something on — an expense, a note: its id, and its place in the plan. */
export interface TaskOption {
  id: string;
  /** « Terrassement › Déblais »: the line named with those above it. */
  label: string;
}

/** The separator of a line's place in the plan: « › » (U+203A), a space on each side. */
export const TASK_PATH_SEPARATOR = ' › ';

/**
 * The plan's lines, flat and in its order — a parent before its children —
 * each named with those above it. The same on the web and the phone.
 */
export function taskOptions(tasks: readonly IWorksiteTask[], above: readonly string[] = []): TaskOption[] {
  return tasks.flatMap((task) => {
    const path = [...above, task.label];
    return [{ id: task.id, label: path.join(TASK_PATH_SEPARATOR) }, ...taskOptions(task.children, path)];
  });
}
