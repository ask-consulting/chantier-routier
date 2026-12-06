import type { IWorksiteTask } from '@chantia/shared';

export interface TaskOption {
  id: string;
  /** Its place in the plan: « Terrassement › Déblais ». */
  label: string;
}

/** The plan's lines, in its order, each named with those above it. */
export function taskOptions(tasks: readonly IWorksiteTask[], above: readonly string[] = []): TaskOption[] {
  return tasks.flatMap((task) => {
    const path = [...above, task.label];
    return [{ id: task.id, label: path.join(' › ') }, ...taskOptions(task.children, path)];
  });
}
