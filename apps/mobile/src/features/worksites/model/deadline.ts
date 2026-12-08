import type { IWorksiteContract } from '@chantia/shared';

/**
 * What the phone takes from the market sheet (docs/28): its time to complete
 * and its last day — facts, never an amount. The rest of the sheet (rates,
 * penalties, references) stays on the web.
 */
export interface Deadline {
  /** In days from the order to start. */
  durationDays: number | null;
  /** `YYYY-MM-DD`: null until the order to start is given. */
  orderToStartDate: string | null;
  /** `YYYY-MM-DD`, the last day of the time to complete: null without both. */
  contractualEndDate: string | null;
}

/** Only the three facts, field by field; nothing at all when they say nothing. */
export function deadlineOf(contract: IWorksiteContract | null): Deadline | null {
  if (!contract || (contract.durationDays === null && contract.contractualEndDate === null)) {
    return null;
  }
  return { durationDays: contract.durationDays, orderToStartDate: contract.orderToStartDate, contractualEndDate: contract.contractualEndDate };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const utc = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));

/** Whole days from `today` to `end`, both `YYYY-MM-DD` on the site's calendar: 0 on the last day, below 0 once past it. */
export function daysUntil(end: string, today: string): number | null {
  return DAY.test(end) && DAY.test(today) ? Math.round((utc(end) - utc(today)) / 86_400_000) : null;
}
