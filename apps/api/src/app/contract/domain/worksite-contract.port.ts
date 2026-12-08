import { IWorksiteContract } from '@chantia/shared';

export const WORKSITE_CONTRACT_PORT = Symbol('WORKSITE_CONTRACT_PORT');

/** A worksite's market sheet (docs/28, step 5). */
export interface WorksiteContractPort {
  /** Its facts; `undefined` for a worksite unknown or deleted, `null` for one without a sheet. */
  facts(worksiteId: string): Promise<IWorksiteContract | null | undefined>;
}
