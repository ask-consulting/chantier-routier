import { formatQuantity as sharedQuantity } from '@chantia/shared';
import type { IContractSection, IPkStretch, IWorksiteTask } from '@chantia/shared';
import type { Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';

/** A quantity in the reading language, up to the millième the API keeps. */
export function formatQuantity(value: number, locale: Locale): string {
  return sharedQuantity(value, locale);
}

/** The lines quantities are recorded on: the lowest ones, each with where it sits. */
export function leafTasks(
  tasks: readonly IWorksiteTask[],
  path: readonly string[] = [],
  top: IWorksiteTask | null = null,
): { task: IWorksiteTask; path: string; phase: { id: string; label: string } | null; within: string }[] {
  return tasks.flatMap((task) => {
    const here = [...path, task.label];
    // The top line it sits under: its phase.
    const phase = top ?? task;
    if (task.children.length > 0) {
      return leafTasks(task.children, here, phase);
    }
    // Under a phase: listed under it, named by the rest of its path. A phase with
    // nothing under it is a line of its own, under no heading — not a group of one.
    return [
      top === null
        ? { task, path: here.join(' › '), phase: null, within: task.label }
        : { task, path: here.join(' › '), phase: { id: phase.id, label: phase.label }, within: here.slice(1).join(' › ') },
    ];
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

export interface ItemGroup<T> {
  /** `null`: the items under no chapter the API named — said « Hors chapitre », last. */
  section: IContractSection | null;
  items: T[];
}

/**
 * The schedule laid out by chapter (docs/28): the chapters in the API's
 * order — never sorted here, so the screen cannot contradict it — each with
 * its items in their own order; the items under no chapter, or under one the
 * API did not name, last. A chapter with no item is left out. No chapter at
 * all: one group, the flat list it was.
 */
export function bySection<T extends { sectionId: string | null }>(items: readonly T[], sections: readonly IContractSection[]): ItemGroup<T>[] {
  if (sections.length === 0) {
    return [{ section: null, items: [...items] }];
  }
  const named = new Set(sections.map((section) => section.id));
  const groups = sections
    .map((section) => ({ section, items: items.filter((item) => item.sectionId === section.id) }))
    .filter((group) => group.items.length > 0);
  const loose = items.filter((item) => item.sectionId === null || !named.has(item.sectionId));
  return loose.length > 0 ? [...groups, { section: null, items: loose }] : groups;
}
