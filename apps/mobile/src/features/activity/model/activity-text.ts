import { ACTIVITY_TALK_TOPICS, CONTROL_RESULT_LABELS, EXPENSE_TYPE_LABELS, formatPk, HseEventKind, MaterialUnit, type ActivityKind, type IActivityItem } from '@chantia/shared';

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

const quantityLabel = (value: number, locale: Locale) => new Intl.NumberFormat(intl(locale), { maximumFractionDigits: 3 }).format(value);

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
  const unit = (value: string, count: number) => (MATERIAL_UNITS.includes(value) ? t(`unitsCounted.${value}`, { count }) : raisedUnit(value));
  const say = (values: Record<string, string | number>) => t(`activity.kinds.${item.kind.replace('.', '_')}`, values);
  switch (item.kind) {
    case 'timesheet.validated':
      return say({ date: day(item.params.date), present: t('activity.present', { count: item.params.present }), absent: t('activity.absent', { count: item.params.absent }) });
    case 'timesheet.corrected':
      return say({ subject, date: day(item.params.date) });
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
