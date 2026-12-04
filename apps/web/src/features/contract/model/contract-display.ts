import type { IWorksiteTask } from '@chantia/shared';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';

/** A quantity in the reading language, up to the millième the API keeps. */
export function formatQuantity(value: number, locale: Locale): string {
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(value);
}

/** The lines quantities are recorded on: the lowest ones, each with where it sits. */
export function leafTasks(tasks: readonly IWorksiteTask[], path: readonly string[] = []): { task: IWorksiteTask; path: string }[] {
  return tasks.flatMap((task) =>
    task.children.length === 0
      ? [{ task, path: [...path, task.label].join(' › ') }]
      : leafTasks(task.children, [...path, task.label]),
  );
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
