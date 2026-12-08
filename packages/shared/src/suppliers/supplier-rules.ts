/**
 * A matricule fiscal as it is stored and compared: no spaces anywhere, upper
 * case — « 1234567 a/m/000 » and « 1234567A/M/000 » are one supplier. Blank
 * means unknown.
 */
export function normalizeTaxId(value: string | null | undefined): string | null {
  const compact = (value ?? '').replace(/\s+/g, '').toUpperCase();
  return compact ? compact : null;
}
