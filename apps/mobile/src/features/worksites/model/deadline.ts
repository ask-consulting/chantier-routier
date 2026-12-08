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
