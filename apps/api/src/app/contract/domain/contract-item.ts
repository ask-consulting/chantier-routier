import { ICreateContractItem, IUpdateContractItem, normalizeItemNumber } from '@chantia/shared';
import {
  DuplicateContractItemShareException,
  InvalidContractItemException,
  InvalidShareStretchException,
} from './contract.exceptions';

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

/**
 * Each share's planned stretch: both ends or neither, the end after the
 * start — as a recorded quantity's. Left out, a share has none.
 */
export function assertShareStretches(
  shares: readonly { plannedPkStartM?: number | null; plannedPkEndM?: number | null }[],
): void {
  shares.forEach((share, index) => {
    const start = share.plannedPkStartM ?? null;
    const end = share.plannedPkEndM ?? null;
    if ((start === null) !== (end === null)) {
      throw new InvalidShareStretchException(index, start === null ? 'plannedPkStartM' : 'plannedPkEndM', 'form.errors.pkBothEnds');
    }
    if (start !== null && end !== null && end < start) {
      throw new InvalidShareStretchException(index, 'plannedPkEndM', 'form.errors.pkOrder');
    }
  });
}
