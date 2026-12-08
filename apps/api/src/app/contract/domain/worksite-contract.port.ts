import { IPutWorksiteContract, IWorksiteContract, IWorksiteContractAmounts } from '@chantia/shared';

export const WORKSITE_CONTRACT_PORT = Symbol('WORKSITE_CONTRACT_PORT');

/** The facts of a sheet as written: texts trimmed, empty ones null. */
export type WorksiteContractFacts = Omit<IPutWorksiteContract, 'expectedUpdatedAt'>;

/** How a write of the facts ended: written (created or changed), or why not. */
export type WorksiteContractWrite =
  | { outcome: 'created' | 'replaced'; contract: IWorksiteContract }
  | { outcome: 'unknown' | 'completed' | 'stale' };

/** How a write of the amount ended. */
export type WorksiteContractAmountWrite =
  | { outcome: 'written'; amounts: IWorksiteContractAmounts }
  | { outcome: 'unknown' | 'completed' | 'stale' | 'none' };

/** A worksite's market sheet (docs/28, step 5). */
export interface WorksiteContractPort {
  /** Its facts; `undefined` for a worksite unknown or deleted, `null` for one without a sheet. */
  facts(worksiteId: string): Promise<IWorksiteContract | null | undefined>;
  /**
   * Creates the sheet, or replaces its facts — never its amount. Under the
   * worksite's share lock, then the sheet's: `expectedUpdatedAt` absent on a
   * sheet that exists is `stale`, as is one that is no longer its.
   */
  putFacts(organizationId: string, userId: string, worksiteId: string, facts: WorksiteContractFacts, expectedUpdatedAt: string | undefined): Promise<WorksiteContractWrite>;
  /** Its amounts, worked out by shared; `undefined` for a worksite unknown or deleted, `null` without a sheet. */
  amounts(worksiteId: string): Promise<IWorksiteContractAmounts | null | undefined>;
  /** Changes the amount alone, under the same locks as the facts: never their date. */
  putAmount(organizationId: string, userId: string, worksiteId: string, amountExclTax: number | null, expectedUpdatedAt: string): Promise<WorksiteContractAmountWrite>;
}
