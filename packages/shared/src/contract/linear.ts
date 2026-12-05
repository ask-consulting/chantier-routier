/**
 * The linear view (« chemin de fer »): along the road, where each layer was
 * planned and where it is done — in metres from the origin, no money.
 */

/** A stretch of the road, `startM` ≤ `endM`, in metres from the origin. */
export interface IPkStretch {
  startM: number;
  endM: number;
}

/** What the view needs of a recorded quantity. */
export interface IPkEntry {
  quantity: number;
  pkStartM: number | null;
  pkEndM: number | null;
}

/**
 * Both ends, put in order; `null` with an end missing, or none at all. A
 * stretch given backwards (« 1+650 à 1+200 ») is the same stretch.
 */
export function pkStretch(start: number | null, end: number | null): IPkStretch | null {
  if (start === null || end === null) {
    return null;
  }
  return start <= end ? { startM: start, endM: end } : { startM: end, endM: start };
}

/**
 * The same ground, without overlaps: stretches that overlap or touch become
 * one, in order along the road. Two days on 1+200–1+400 and 1+300–1+650 are
 * 1+200–1+650 done, not 650 m.
 */
export function mergeStretches(stretches: readonly IPkStretch[]): IPkStretch[] {
  const sorted = stretches
    .map((s) => pkStretch(s.startM, s.endM) as IPkStretch)
    .sort((a, b) => a.startM - b.startM || a.endM - b.endM);
  const merged: IPkStretch[] = [];
  for (const stretch of sorted) {
    const last = merged[merged.length - 1];
    if (last && stretch.startM <= last.endM) {
      last.endM = Math.max(last.endM, stretch.endM);
    } else {
      merged.push({ ...stretch });
    }
  }
  return merged;
}

/**
 * Where the road is done, from its entries: an entry cancelled (corrected to
 * 0) covers nothing, nor does one recorded without a PK.
 */
export function doneStretches(entries: readonly IPkEntry[]): IPkStretch[] {
  return mergeStretches(
    entries
      .filter((entry) => entry.quantity > 0)
      .map((entry) => pkStretch(entry.pkStartM, entry.pkEndM))
      .filter((stretch): stretch is IPkStretch => stretch !== null),
  );
}

/** Metres covered; the stretches are counted as given — merge them first. */
export function stretchesLength(stretches: readonly IPkStretch[]): number {
  return stretches.reduce((sum, s) => sum + (s.endM - s.startM), 0);
}

/** Metres of `done` that fall within `planned` — done where it was meant to be. */
export function doneWithin(done: readonly IPkStretch[], planned: IPkStretch): number {
  return mergeStretches(done).reduce(
    (sum, s) => sum + Math.max(0, Math.min(s.endM, planned.endM) - Math.max(s.startM, planned.startM)),
    0,
  );
}

/** What a layer of the view says about the road, from its plan and its entries. */
export interface ILayerProgress {
  planned: IPkStretch | null;
  done: IPkStretch[];
  doneMetres: number;
  doneWithinPlannedMetres: number | null;
  entriesWithoutPk: number;
}

export function layerProgress(
  plannedStartM: number | null,
  plannedEndM: number | null,
  entries: readonly IPkEntry[],
): ILayerProgress {
  return layerProgressOf(
    plannedStartM,
    plannedEndM,
    doneStretches(entries),
    entries.filter((e) => e.quantity > 0 && (e.pkStartM === null || e.pkEndM === null)).length,
  );
}

/**
 * The same, from the done stretches already found — merged by the database,
 * say, rather than read entry by entry. They are merged again here: given in
 * any order, overlapping or not, the answer is the same.
 */
export function layerProgressOf(
  plannedStartM: number | null,
  plannedEndM: number | null,
  doneGiven: readonly IPkStretch[],
  entriesWithoutPk: number,
): ILayerProgress {
  const planned = pkStretch(plannedStartM, plannedEndM);
  const done = mergeStretches(doneGiven);
  return {
    planned,
    done,
    doneMetres: stretchesLength(done),
    doneWithinPlannedMetres: planned ? doneWithin(done, planned) : null,
    entriesWithoutPk,
  };
}

/** The smallest stretch holding every one given; `null` for none. */
export function extentOf(stretches: readonly (IPkStretch | null)[]): IPkStretch | null {
  const present = stretches.filter((s): s is IPkStretch => s !== null);
  if (present.length === 0) {
    return null;
  }
  return {
    startM: Math.min(...present.map((s) => s.startM)),
    endM: Math.max(...present.map((s) => s.endM)),
  };
}
