import { formatQuantity, WORKSITE_CONTRACT_LIMITS as LIMITS, type IWorksiteContract } from '@chantia/shared';

/**
 * What the phone takes from the market sheet (docs/28) to show it offline:
 * its facts, field by field — never an amount, never where the DAO said it
 * (`sources`), never its dates of change. The last day is worked out by
 * shared's `contractualEndDateOf`, never kept.
 */
export interface MarketFacts {
  label: string;
  tenderNumber: string | null;
  lot: string | null;
  durationDays: number | null;
  orderToStartDate: string | null;
  vatPermille: number | null;
  retentionPermille: number | null;
  performanceBondPermille: number | null;
  penaltyPerDayDivisor: number | null;
  penaltyCapPermille: number | null;
  warrantyMonths: number | null;
  priceRevision: boolean | null;
}

const FIELDS = [
  'label',
  'tenderNumber',
  'lot',
  'durationDays',
  'orderToStartDate',
  'vatPermille',
  'retentionPermille',
  'performanceBondPermille',
  'penaltyPerDayDivisor',
  'penaltyCapPermille',
  'warrantyMonths',
  'priceRevision',
] as const;

/** Only the facts, field by field: a field the API adds one day is not kept by accident. */
export function factsOf(sheet: IWorksiteContract | null): MarketFacts | null {
  if (!sheet) {
    return null;
  }
  return Object.fromEntries(FIELDS.map((field) => [field, sheet[field]])) as unknown as MarketFacts;
}

const textOrNull = (value: unknown, max: number) => value === null || (typeof value === 'string' && value.length <= max);
const wholeOrNull = (value: unknown, min: number, max: number) => value === null || (Number.isInteger(value) && (value as number) >= min && (value as number) <= max);
const permille = (value: unknown) => wholeOrNull(value, LIMITS.permilleMin, LIMITS.permille);

/** The facts read back from the phone, as this app writes them — a field more or out of bounds, and nothing is shown. `null`: no sheet yet. */
export function isKeptFacts(value: unknown): value is MarketFacts | null {
  if (value === null) {
    return true;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const f = value as Record<string, unknown>;
  return (
    Object.keys(f).sort().join(',') === [...FIELDS].sort().join(',') &&
    typeof f.label === 'string' &&
    f.label.length >= 1 &&
    f.label.length <= LIMITS.label &&
    textOrNull(f.tenderNumber, LIMITS.tenderNumber) &&
    textOrNull(f.lot, LIMITS.lot) &&
    wholeOrNull(f.durationDays, LIMITS.durationDaysMin, LIMITS.durationDays) &&
    (f.orderToStartDate === null || (typeof f.orderToStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.orderToStartDate))) &&
    permille(f.vatPermille) &&
    permille(f.retentionPermille) &&
    permille(f.performanceBondPermille) &&
    wholeOrNull(f.penaltyPerDayDivisor, LIMITS.penaltyPerDayDivisorMin, LIMITS.penaltyPerDayDivisor) &&
    permille(f.penaltyCapPermille) &&
    wholeOrNull(f.warrantyMonths, LIMITS.warrantyMonthsMin, LIMITS.warrantyMonths) &&
    (f.priceRevision === null || typeof f.priceRevision === 'boolean')
  );
}

/** A number as the web's sheet writes it: Latin digits in both languages, up to the thousandth. */
// Shared's, as the web (#714): « 1 200 » in Arabic too, never `Intl`'s « 1.200 ».
export const sheetNumber = (value: number, locale: 'fr' | 'ar') => formatQuantity(value, locale);
