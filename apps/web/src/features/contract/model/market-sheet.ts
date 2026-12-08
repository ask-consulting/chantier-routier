import { WORKSITE_CONTRACT_LIMITS as LIMITS, type IPutWorksiteContract, type IWorksiteContract, type WorksiteContractFactField } from '@chantia/shared';

/**
 * The market sheet's form (docs/28, screen 1), as typed: every fact a text,
 * the rates in percent (« 5 », « 2,5 »), the penalty as its divisor (« 2000 »
 * for 1/2000 a day), the price revision a choice of three.
 */
export interface MarketSheetForm {
  label: string;
  tenderNumber: string;
  lot: string;
  durationDays: string;
  orderToStartDate: string;
  vatPercent: string;
  retentionPercent: string;
  performanceBondPercent: string;
  penaltyPerDayDivisor: string;
  penaltyCapPercent: string;
  warrantyMonths: string;
  priceRevision: '' | 'revisable' | 'firm';
}

/** A rate in thousandths as typed in percent: one decimal at most, `50` is « 5 ». */
export const percentOf = (permille: number | null): string => (permille === null ? '' : String(permille / 10));

/** What a sheet's facts read as in the form; an empty form without a sheet. */
export function formOf(sheet: IWorksiteContract | null): MarketSheetForm {
  const whole = (value: number | null) => (value === null ? '' : String(value));
  return {
    label: sheet?.label ?? '',
    tenderNumber: sheet?.tenderNumber ?? '',
    lot: sheet?.lot ?? '',
    durationDays: whole(sheet?.durationDays ?? null),
    orderToStartDate: sheet?.orderToStartDate ?? '',
    vatPercent: percentOf(sheet?.vatPermille ?? null),
    retentionPercent: percentOf(sheet?.retentionPermille ?? null),
    performanceBondPercent: percentOf(sheet?.performanceBondPermille ?? null),
    penaltyPerDayDivisor: whole(sheet?.penaltyPerDayDivisor ?? null),
    penaltyCapPercent: percentOf(sheet?.penaltyCapPermille ?? null),
    warrantyMonths: whole(sheet?.warrantyMonths ?? null),
    priceRevision: sheet?.priceRevision === true ? 'revisable' : sheet?.priceRevision === false ? 'firm' : '',
  };
}

type Read<T> = { ok: true; value: T } | { ok: false };
const ok = <T>(value: T): Read<T> => ({ ok: true, value });
const refused: Read<never> = { ok: false };

/** A whole number from `min` to `max`, or nothing typed. */
function wholeIn(text: string, min: number, max: number): Read<number | null> {
  const trimmed = text.trim();
  if (trimmed === '') {
    return ok(null);
  }
  if (!/^\d+$/.test(trimmed)) {
    return refused;
  }
  const value = Number(trimmed);
  return value >= min && value <= max ? ok(value) : refused;
}

/** A rate typed in percent, one decimal at most, kept in thousandths: « 2,5 » is 25. */
function permilleOf(text: string): Read<number | null> {
  const trimmed = text.trim();
  if (trimmed === '') {
    return ok(null);
  }
  if (!/^\d+([.,]\d)?$/.test(trimmed)) {
    return refused;
  }
  const value = Math.round(Number(trimmed.replace(',', '.')) * 10);
  return value >= LIMITS.permilleMin && value <= LIMITS.permille ? ok(value) : refused;
}

/** A real day, `YYYY-MM-DD`, or nothing. */
function dayOf(text: string): Read<string | null> {
  if (text === '') {
    return ok(null);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return refused;
  }
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? ok(text) : refused;
}

/** A text kept trimmed, null once empty, within its bound. */
function textOf(text: string, max: number): Read<string | null> {
  const trimmed = text.trim();
  return trimmed.length > max ? refused : ok(trimmed === '' ? null : trimmed);
}

/**
 * The facts to send, every one each time (`null` clears it), or the fields
 * typed wrong, by the API's own names — so that the same field shows the
 * error, whether the screen or the API finds it.
 */
export function factsOf(form: MarketSheetForm): { facts: Omit<IPutWorksiteContract, 'expectedUpdatedAt'> } | { wrong: WorksiteContractFactField[] } {
  const read = {
    label: textOf(form.label, LIMITS.label),
    tenderNumber: textOf(form.tenderNumber, LIMITS.tenderNumber),
    lot: textOf(form.lot, LIMITS.lot),
    durationDays: wholeIn(form.durationDays, LIMITS.durationDaysMin, LIMITS.durationDays),
    orderToStartDate: dayOf(form.orderToStartDate),
    vatPermille: permilleOf(form.vatPercent),
    retentionPermille: permilleOf(form.retentionPercent),
    performanceBondPermille: permilleOf(form.performanceBondPercent),
    penaltyPerDayDivisor: wholeIn(form.penaltyPerDayDivisor, LIMITS.penaltyPerDayDivisorMin, LIMITS.penaltyPerDayDivisor),
    penaltyCapPermille: permilleOf(form.penaltyCapPercent),
    warrantyMonths: wholeIn(form.warrantyMonths, LIMITS.warrantyMonthsMin, LIMITS.warrantyMonths),
    priceRevision: ok(form.priceRevision === '' ? null : form.priceRevision === 'revisable'),
  } satisfies Record<WorksiteContractFactField, Read<unknown>>;
  const wrong = (Object.keys(read) as WorksiteContractFactField[]).filter((field) => !read[field].ok);
  // The label is the one fact required.
  if (read.label.ok && read.label.value === null) {
    wrong.unshift('label');
  }
  if (wrong.length > 0) {
    return { wrong };
  }
  const value = <T>(entry: Read<T>) => (entry as { ok: true; value: T }).value;
  return {
    facts: {
      label: value(read.label)!,
      tenderNumber: value(read.tenderNumber),
      lot: value(read.lot),
      durationDays: value(read.durationDays),
      orderToStartDate: value(read.orderToStartDate),
      vatPermille: value(read.vatPermille),
      retentionPermille: value(read.retentionPermille),
      performanceBondPermille: value(read.performanceBondPermille),
      penaltyPerDayDivisor: value(read.penaltyPerDayDivisor),
      penaltyCapPermille: value(read.penaltyCapPermille),
      warrantyMonths: value(read.warrantyMonths),
      priceRevision: value(read.priceRevision),
    },
  };
}
