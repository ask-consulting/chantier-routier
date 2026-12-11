import { ACTIVITY_TALK_TOPICS, CONTROL_RESULT_LABELS, EXPENSE_TYPE_LABELS, formatPk, formatQuantity, HseEventKind, MaterialUnit, type ActivityKind, type IActivityItem } from '@chantia/shared';

type Translate = (key: string, values?: Record<string, string | number>) => string;
type Locale = 'fr' | 'ar';

/** A name inside a line: isolated, first strong — an Arabic name in a French line keeps its place. */
const isolate = (text: string) => `\u2068${text}\u2069`;
const intl = (locale: Locale) => (locale === 'ar' ? 'ar-TN' : 'fr-TN');

/** A `YYYY-MM-DD` day as people read it — the day itself, wherever the phone is. */
export const dayLabel = (day: string, locale: Locale) =>
  new Intl.DateTimeFormat(intl(locale), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** When it happened, on the site's clock, on 24 hours. */
export const momentLabel = (instant: string, locale: Locale) =>
  new Intl.DateTimeFormat(intl(locale), { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'Africa/Tunis' }).format(new Date(instant));

const MATERIAL_UNITS: readonly string[] = Object.values(MaterialUnit);
const HSE_KINDS: readonly string[] = Object.values(HseEventKind);
const TALK_TOPICS: readonly string[] = ACTIVITY_TALK_TOPICS;

/** A contract unit written by hand: « m2 », « m3 », « م3 » raised — anything else as kept (the web's `raisedUnit`, #694). */
export const raisedUnit = (unit: string) => unit.replace(/^(k?m|م)([23])$/u, (_, base: string, power: string) => `${base}${power === '2' ? '\u00b2' : '\u00b3'}`);

/**
 * A contract's unit as typed in the schedule, read as the material unit it
 * means when there is one: « u » is a count of pieces — said in words, agreed
 * with the number, never « 120 u » (the web's `countedUnit`, #713).
 */
export const countedUnit = (unit: string) => (unit.trim().toLowerCase() === 'u' ? 'piece' : unit);

/** A unit after its number: a material's in words agreed with it, a contract's raised (the web's `unitWords`, #713). */
function unitSaid(typed: string, count: number, t: Translate): string {
  const unit = countedUnit(typed);
  return MATERIAL_UNITS.includes(unit) ? t(`unitsCounted.${unit}`, { count }) : raisedUnit(unit);
}

// Shared's, as the web (#714): « 1 200 » in Arabic too, never `Intl`'s « 1.200 ».
const quantityLabel = (value: number, locale: Locale) => formatQuantity(value, locale);

/**
 * The kinds this phone words. Shared may know more — a kind added for the
 * web first (docs/36's safety events): the phone skips it until it has its
 * words, never shows a raw code, and keeps compiling (docs/26).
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
 * One event in words, from its kind and its params (docs/26): a day, a
 * quantity, a code's label, a PK — and the names it carries, isolated, or a
 * dash. Never a raw code, never an amount (there is none). `null`: a kind
 * this phone has no words for yet — the feed skips it.
 */
export function activityLine(item: IActivityItem, locale: Locale, t: Translate): string | null {
  const task = isolate(item.task?.label ?? t('activity.unnamed'));
  const subject = isolate(item.subjectLabel ?? t('activity.unnamed'));
  const day = (value: string) => dayLabel(value, locale);
  const qty = (value: number) => quantityLabel(value, locale);
  // A material's unit in its own words, agreed with the number (« 6 sacs »); a contract's, raised.
  const unit = (value: string, count: number) => unitSaid(value, count, t);
  const say = (values: Record<string, string | number>) => t(`activity.kinds.${item.kind.replace('.', '_')}`, values);
  switch (item.kind) {
    case 'timesheet.validated':
      return say({ date: day(item.params.date), present: t('activity.present', { count: item.params.present }), absent: t('activity.absent', { count: item.params.absent }) });
    case 'timesheet.corrected':
      // Named only to whoever reads the timesheet there (#711), never a worker deleted since: « a worker », never « — » (the web, #713).
      return t(`activity.kinds.timesheet_corrected.${item.subjectLabel === null ? 'unnamed' : 'named'}`, { subject, date: day(item.params.date) });
    case 'task.done':
    case 'task.reopened':
      return say({ task });
    case 'quantity.recorded': {
      // Both ends, one (said alone), or none.
      const ends = [item.params.pkStartM, item.params.pkEndM].filter((metres): metres is number => metres !== null).map(formatPk);
      const pk = ends.length === 2 ? t('activity.pk.both', { start: ends[0]!, end: ends[1]! }) : ends.length === 1 ? t('activity.pk.one', { start: ends[0]! }) : '';
      return say({ task, subject, quantity: qty(item.params.quantity), unit: unit(item.params.unit, item.params.quantity), pk });
    }
    case 'control.checked':
      // A check has no name of its own: its plan line says which.
      return say({ task, result: CONTROL_RESULT_LABELS[item.params.result][locale], photos: t('activity.photos', { count: item.params.photoCount }) });
    case 'expense.recorded':
    case 'expense.cancelled':
      return say({ type: EXPENSE_TYPE_LABELS[item.params.type][locale], onTask: item.task ? t('activity.onTask', { task }) : '' });
    case 'consumption.recorded':
      return say({ subject, task, quantity: qty(item.params.quantity), unit: unit(item.params.unit, item.params.quantity) });
    case 'equipment.assigned':
      return say({ subject, from: day(item.params.from), until: item.params.to === null ? '' : t('activity.until', { day: day(item.params.to) }) });
    case 'equipment.released':
      return say({ subject, date: day(item.params.date) });
    case 'equipment.logged':
      return say({ subject, date: day(item.params.date), hours: qty(item.params.hours) });
    case 'plan.edited': {
      const { start, end } = item.params;
      return say({ task, action: t(`activity.planActions.${item.params.action}`), dates: start !== null && end !== null ? t('activity.dates', { start: day(start), end: day(end) }) : '' });
    }
    case 'delivery.received':
      return say({ subject, quantity: qty(item.params.quantity), unit: unit(item.params.unit, item.params.quantity), order: item.params.order === null ? '' : t('activity.order', { order: isolate(item.params.order) }) });
    case 'journal.noted':
      return say({ date: day(item.params.date) });
    case 'measurement.submitted':
      return say({ number: item.params.number, periodEnd: day(item.params.periodEnd) });
    case 'measurement.signed':
      return say({ number: item.params.number, paper: item.params.mode === 'offline' ? t('activity.paper') : '' });
    case 'measurement.refused':
      return say({ number: item.params.number });
    case 'hse.reported':
      // Its kind alone: never a severity, a victim, a text (docs/36 §5.3). A kind this phone does not know: skipped.
      return HSE_KINDS.includes(item.params.kind) ? t(`activity.kinds.hse_reported.${item.params.kind}`) : null;
    case 'safety_talk.held':
      // The topic's code, `other` for a free text — never the text itself, the participants or the notes.
      return TALK_TOPICS.includes(item.params.topic) ? say({ topic: t(`activity.talkTopics.${item.params.topic}`) }) : null;
    default:
      // A kind shared knows and this phone does not word yet: skipped, never a raw code.
      return null;
  }
}

/**
 * A delivery is told one line per material (docs/26, #707): the feed draws it
 * as one block listing them — the web's rule (#709). Lines go together when
 * they follow each other and share the kind, the author and the order, within
 * a second of the block's first line — not the same instant: the API sets each
 * line a millisecond after the one before. Without an order, nothing says two
 * lines are one delivery: each stays alone.
 */
export type FeedEntry<T> = { kind: 'one'; row: T } | { kind: 'delivery'; rows: T[] };

const SAME_DELIVERY_MS = 1000;

const sameDelivery = (first: IActivityItem, next: IActivityItem) =>
  first.kind === 'delivery.received' &&
  next.kind === 'delivery.received' &&
  first.params.order !== null &&
  first.params.order === next.params.order &&
  (first.actor?.id ?? null) === (next.actor?.id ?? null) &&
  Math.abs(Date.parse(first.occurredAt) - Date.parse(next.occurredAt)) < SAME_DELIVERY_MS;

export function groupDeliveries<T extends { item: IActivityItem }>(rows: readonly T[]): FeedEntry<T>[] {
  const blocks: T[][] = [];
  for (const row of rows) {
    const open = blocks.at(-1);
    // Measured from the block's first line, so a chain of lines never drifts past a second.
    if (open && sameDelivery(open[0]!.item, row.item)) {
      open.push(row);
    } else {
      blocks.push([row]);
    }
  }
  // The feed reads newest first; a delivery's materials read in the order's order, the first written first.
  return blocks.map((block) =>
    block.length === 1 ? { kind: 'one', row: block[0]! } : { kind: 'delivery', rows: [...block].sort((a, b) => Date.parse(a.item.occurredAt) - Date.parse(b.item.occurredAt)) },
  );
}

/** A delivery block's head and its lines: the pieces of the one-line sentence, the order isolated. */
export function deliveryWords(rows: readonly IActivityItem[], locale: Locale, t: Translate): { title: string; lines: string[] } {
  const order = rows[0]!.kind === 'delivery.received' ? rows[0]!.params.order : null;
  return {
    title: t('activity.delivery.title', { order: isolate(order ?? '') }),
    lines: rows.map((item) =>
      item.kind === 'delivery.received'
        ? t('activity.delivery.line', {
            subject: isolate(item.subjectLabel ?? t('activity.unnamed')),
            quantity: quantityLabel(item.params.quantity, locale),
            unit: unitSaid(item.params.unit, item.params.quantity, t),
          })
        : '',
    ),
  };
}
