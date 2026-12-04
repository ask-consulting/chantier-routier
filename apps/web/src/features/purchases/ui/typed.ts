/** A number as typed — a comma or a point — or `null` when it is not one of at least `min`. */
export function typed(value: string, min: number): number | null {
  const number = Number(value.trim().replace(',', '.'));
  return value.trim() !== '' && Number.isFinite(number) && number >= min ? number : null;
}

/** Today, `YYYY-MM-DD`, as a date input wants it. */
export const today = (): string => new Date().toISOString().slice(0, 10);
