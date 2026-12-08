import type { ITaskMeasureFigures, IWorksiteTask } from '@chantia/shared';
import { ALL_READY } from '@/shared/config/readiness';

/**
 * The box « faite » on the web (docs/27): mark a lowest line done, reopen it
 * with a reason, read its history. Its routes come with the back's second PR:
 * until they are served on dev, the progress is entered as before.
 */
export const DONE_READY: boolean = ALL_READY || false;

/**
 * How a lowest line's progress is entered here:
 * - `control`: by a check on the site, never by hand;
 * - `measured`: from its quantities, entered elsewhere;
 * - `box`: the box « faite »;
 * - `requalify`: a percentage entered before, read only, until marked done or measured;
 * - `slider`: the percentage by hand, as long as the box is not served.
 */
export type LineMode = 'control' | 'measured' | 'box' | 'requalify' | 'slider';

/** Said by `progressBy` alone once the box is served: never inferred from `measure` (docs/27). */
export function lineMode(line: IWorksiteTask, ready: boolean): LineMode {
  if (line.isControl) {
    return 'control';
  }
  if (!ready || line.progressBy === undefined) {
    return line.progressFromQuantities === true ? 'measured' : 'slider';
  }
  switch (line.progressBy) {
    case 'done':
      return 'box';
    case 'requalify':
      return 'requalify';
    case 'control':
      return 'control';
    default:
      // `quantities` — and `children`, which a lowest line never has: nothing to enter here.
      return 'measured';
  }
}

/** A quantity: two decimals at most, none when whole, Latin digits in both languages. */
export const quantity = (value: number) => String(Math.round(value * 100) / 100);

/** « 30 / 100 t », isolated left to right: an Arabic sentence never turns the figures round. The unit as the schedule writes it. */
export const doneOverPlanned = (measure: ITaskMeasureFigures) => `\u2066${quantity(measure.done)} / ${quantity(measure.planned)} ${measure.unit}\u2069`;
