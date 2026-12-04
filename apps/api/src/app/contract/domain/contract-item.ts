import { ICreateContractItem, IUpdateContractItem, normalizeItemNumber } from '@chantia/shared';
import { DuplicateContractItemShareException, InvalidContractItemException } from './contract.exceptions';

/** What a schedule's item reads once its typing is tidied: no stray spaces, nothing empty. */
export function tidyItem<T extends IUpdateContractItem>(data: T): T {
  const tidy: IUpdateContractItem = { ...data };
  if (data.number !== undefined) {
    tidy.number = normalizeItemNumber(data.number);
  }
  if (data.label !== undefined) {
    tidy.label = data.label.trim();
  }
  if (data.unit !== undefined) {
    tidy.unit = data.unit.trim();
  }
  for (const field of ['number', 'label', 'unit'] as const) {
    if (tidy[field] !== undefined && tidy[field] === '') {
      throw new InvalidContractItemException(field);
    }
  }
  return tidy as T;
}

export const tidyNewItem = (data: ICreateContractItem): ICreateContractItem => tidyItem(data);

/** Each item at most once on a task. */
export function assertDistinctShares(itemIds: readonly string[]): void {
  const seen = new Set<string>();
  itemIds.forEach((id, index) => {
    if (seen.has(id)) {
      throw new DuplicateContractItemShareException(index);
    }
    seen.add(id);
  });
}
