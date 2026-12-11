import { CONTROL_RESULT_LABELS, EXPENSE_TYPE_LABELS, formatPk, type ActivityKind, type IActivityItem, formatQuantity as sharedQuantity } from '@chantia/shared';
import { intlLocale, type Locale } from '@/shared/i18n/config';

/** A message key per kind, under `activity.kinds`: a dot would read as a path. */
export const messageKey = (kind: IActivityItem['kind']) => kind.replace('.', '_');

/** A `YYYY-MM-DD` day as people read it — the day itself, wherever the browser is. */
export const dayLabel = (day: string, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** When it happened, on the site's clock, on 24 hours. */
export const momentLabel = (instant: string, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'Africa/Tunis' }).format(new Date(instant));

/**
 * A name inside a line, isolated (first strong isolate … pop): an Arabic plan
 * line in a French sentence, or a Latin one in a tounsi sentence, keeps its
 * place and leaves the sentence's direction alone.
 */
export const isolate = (text: string) => `\u2068${text}\u2069`;

const quantityLabel = (value: number, locale: Locale) => sharedQuantity(value, locale);

/**
 * The kinds this screen words. Shared may know more — docs/36's safety events
 * come with the API first: the feed skips such a kind until it has its words,
 * never shows a raw key, and keeps compiling (docs/26, as the phone's #629).
 */
export const WORDED_KINDS = [
  'timesheet.validated',
  'timesheet.corrected',
  'task.done',
  'task.reopened',
  'quantity.recorded',
  'control.checked',
  'expense.recorded',
  'expense.cancelled',
  'consumption.recorded',
  'equipment.assigned',
  'equipment.released',
  'equipment.logged',
  'plan.edited',
  'delivery.received',
  'journal.noted',
  'measurement.submitted',
  'measurement.signed',
  'measurement.refused',
  'hse.reported',
  'safety_talk.held',
] as const satisfies readonly ActivityKind[];
export type WordedKind = (typeof WORDED_KINDS)[number];

/**
 * What `activity.kinds.<kind>` is worded with: each param formatted for the
 * reader (a day, a quantity, a code's label, a PK), and the names the item
 * carries — its plan line, its subject — or a dash when it has none. Never a
 * raw code shown, never an amount (there is none to show).
 */
/**
 * A unit as kept (`m3`, `t`, `bag`…) as people read it: the material's word
 * agreed with its number when there is one (« m³ », « 6 sacs »), else the
 * contract's own unit, its square and cube raised (« m2 » → « m² »).
 */
export type UnitLabel = (unit: string, count: number) => string;

/** A contract unit written by hand: « m2 », « m3 », « م3 » raised — anything else as kept. */
export const raisedUnit = (unit: string) => unit.replace(/^(k?m|م)([23])$/u, (_, base: string, power: string) => `${base}${power === '2' ? '²' : '³'}`);

/**
 * A contract's unit as typed in the schedule, read as the material unit it
 * means when there is one: « u » is a count of pieces — said in words, agreed
 * with the number, never « 120 u ». Any other is kept as typed.
 */
export const countedUnit = (unit: string) => (unit.trim().toLowerCase() === 'u' ? 'piece' : unit);

/** The feed's units in words, from `materials.unitsCounted`: a material's agreed with its number, a contract's raised. */
export function unitWords(units: { has: (key: string) => boolean; (key: string, values: { count: number }): string }): UnitLabel {
  return (typed, count) => {
    const unit = countedUnit(typed);
    return units.has(unit) ? units(unit, { count }) : raisedUnit(unit);
  };
}

export function activityValues(item: IActivityItem, locale: Locale, unnamed: string, unitLabel: UnitLabel = raisedUnit): Record<string, string | number> | null {
  const task = isolate(item.task?.label ?? unnamed);
  const subject = isolate(item.subjectLabel ?? unnamed);
  const day = (value: string) => dayLabel(value, locale);
  const qty = (value: number) => quantityLabel(value, locale);
  switch (item.kind) {
    case 'timesheet.validated':
      return { date: day(item.params.date), present: item.params.present, absent: item.params.absent };
    case 'timesheet.corrected':
      // Named only to whoever reads the timesheet there (#711), and never a worker deleted since: « un ouvrier », never « — ».
      return { subject, named: item.subjectLabel === null ? 'no' : 'yes', date: day(item.params.date) };
    case 'task.done':
    case 'task.reopened':
      return { task };
    case 'quantity.recorded': {
      // Both ends, one (said alone), or none.
      const ends = [item.params.pkStartM, item.params.pkEndM].filter((metres): metres is number => metres !== null);
      const hasPk = ends.length === 2 ? 'both' : ends.length === 1 ? 'one' : 'no';
      return { task, subject, quantity: qty(item.params.quantity), unit: unitLabel(item.params.unit, item.params.quantity), hasPk, pkStart: ends[0] === undefined ? '' : formatPk(ends[0]), pkEnd: ends[1] === undefined ? '' : formatPk(ends[1]) };
    }
    case 'control.checked':
      // A check has no name of its own: its plan line says which.
      return { task, result: CONTROL_RESULT_LABELS[item.params.result][locale], photoCount: item.params.photoCount };
    case 'expense.recorded':
    case 'expense.cancelled':
      // An expense of the whole worksite has no plan line: none said, never « on — ».
      return { type: EXPENSE_TYPE_LABELS[item.params.type][locale], task, hasTask: item.task ? 'yes' : 'no' };
    case 'consumption.recorded':
      return { subject, task, quantity: qty(item.params.quantity), unit: unitLabel(item.params.unit, item.params.quantity) };
    case 'equipment.assigned':
      return { subject, from: day(item.params.from), hasTo: item.params.to === null ? 'no' : 'yes', to: item.params.to === null ? '' : day(item.params.to) };
    case 'equipment.released':
      return { subject, date: day(item.params.date) };
    case 'equipment.logged':
      return { subject, date: day(item.params.date), hours: qty(item.params.hours) };
    case 'plan.edited': {
      const { start, end } = item.params;
      const dates = start !== null && end !== null;
      return { task, action: item.params.action, hasDates: dates ? 'yes' : 'no', start: dates ? day(start) : '', end: dates ? day(end) : '' };
    }
    case 'delivery.received':
      return { subject, quantity: qty(item.params.quantity), unit: unitLabel(item.params.unit, item.params.quantity), hasOrder: item.params.order === null ? 'no' : 'yes', order: item.params.order === null ? '' : isolate(item.params.order) };
    case 'journal.noted':
      return { date: day(item.params.date) };
    case 'measurement.submitted':
      return { number: item.params.number, periodEnd: day(item.params.periodEnd) };
    case 'measurement.signed':
      return { number: item.params.number, mode: item.params.mode };
    case 'measurement.refused':
      return { number: item.params.number };
    case 'hse.reported':
      // Its kind alone: never a severity, a victim, a text (docs/36 §5.3).
      return { kind: item.params.kind };
    case 'safety_talk.held':
      return { topic: item.params.topic };
    default:
      // A kind shared knows and this screen does not word yet: `null`, and the feed skips it.
      return null;
  }
}

/**
 * A delivery is told one line per material (docs/26, #707): the feed draws it
 * as one block listing them. Lines go together when they follow each other and
 * share the kind, the author and the order, written within the same second —
 * not the same instant: the API sets each line a millisecond after the one
 * before, to keep the order's own order. Without an order, nothing says two
 * lines are one delivery: each stays alone.
 */
export type FeedEntry<T> = { kind: 'one'; row: T } | { kind: 'delivery'; rows: T[] };

const SAME_DELIVERY_MS = 1000;

export function groupDeliveries<T extends { item: IActivityItem }>(rows: readonly T[]): FeedEntry<T>[] {
  const entries: FeedEntry<T>[] = [];
  let open: T[] | null = null;
  const sameDelivery = (a: IActivityItem, b: IActivityItem) =>
    a.kind === 'delivery.received' &&
    b.kind === 'delivery.received' &&
    a.params.order !== null &&
    a.params.order === b.params.order &&
    (a.actor?.id ?? null) === (b.actor?.id ?? null) &&
    Math.abs(Date.parse(a.occurredAt) - Date.parse(b.occurredAt)) < SAME_DELIVERY_MS;
  for (const row of rows) {
    // Measured from the block's first line, so a chain of lines never drifts past a second.
    if (open && sameDelivery(open[0]!.item, row.item)) {
      open.push(row);
      continue;
    }
    open = row.item.kind === 'delivery.received' ? [row] : null;
    entries.push(open ? { kind: 'delivery', rows: open } : { kind: 'one', row });
  }
  return entries.map((entry) => {
    if (entry.kind === 'one' || entry.rows.length > 1) {
      // The feed reads newest first; a delivery's materials read in the order's order, the first written first.
      return entry.kind === 'one' ? entry : { kind: 'delivery', rows: [...entry.rows].sort((a, b) => Date.parse(a.item.occurredAt) - Date.parse(b.item.occurredAt)) };
    }
    return { kind: 'one', row: entry.rows[0]! };
  });
}
