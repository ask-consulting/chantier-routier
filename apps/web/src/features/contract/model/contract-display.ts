import type { IPkStretch, IWorksiteTask } from '@chantia/shared';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';

/** A quantity in the reading language, up to the millième the API keeps. */
export function formatQuantity(value: number, locale: Locale): string {
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(value);
}

/** The lines quantities are recorded on: the lowest ones, each with where it sits. */
export function leafTasks(
  tasks: readonly IWorksiteTask[],
  path: readonly string[] = [],
): { task: IWorksiteTask; path: string; phase: string; within: string }[] {
  return tasks.flatMap((task) => {
    const here = [...path, task.label];
    if (task.children.length > 0) {
      return leafTasks(task.children, here);
    }
    // Its phase heads the list it is chosen from; the rest says which one it is.
    const [phase = task.label, ...rest] = here;
    return [{ task, path: here.join(' › '), phase, within: rest.length > 0 ? rest.join(' › ') : task.label }];
  });
}

/**
 * Why the API refused, as a key under `form.errors.*` — `null` when it gave
 * none this screen knows how to say.
 */
export function refusal(error: unknown, known: (key: string) => boolean): string | null {
  const code = error instanceof ApiError ? error.fields?.[0]?.code : undefined;
  const key = code?.startsWith('form.errors.') ? code.slice('form.errors.'.length) : null;
  return key !== null && known(key) ? key : null;
}

/**
 * Where a stretch sits on the line drawn for `extent`, in percent from its
 * start: a stretch too short to see is drawn a sliver wide.
 */
export function stretchOnLine(stretch: IPkStretch, extent: IPkStretch): { left: number; width: number } {
  const length = Math.max(1, extent.endM - extent.startM);
  const left = ((Math.max(stretch.startM, extent.startM) - extent.startM) / length) * 100;
  const right = ((Math.min(stretch.endM, extent.endM) - extent.startM) / length) * 100;
  return { left: Math.min(100, Math.max(0, left)), width: Math.max(0.5, right - left) };
}
