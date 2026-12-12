import { MAX_FILE_BYTES } from './file-type';

/** 409 on sending a file — a photo, a receipt, a plan, a tender's files — when the company's space does not hold it: nothing to try again until room is made. */
export const STORAGE_QUOTA_EXCEEDED = 'form.errors.storageQuotaExceeded';

/** `low`: from 80 % of the space. `full`: the largest file allowed no longer fits — a smaller one may still. */
export type StorageLevel = 'ok' | 'low' | 'full';

/**
 * What the company's files take of its space: `GET /organization/storage`,
 * under `organization:manage`, never cached. In bytes, as kept, the drafts of
 * a tender's import included: the count a tender is refused on. A photo or a
 * receipt is refused on the files alone, so this may say `full` a little
 * before, never after. Nothing is ever deleted for lack of room: the next file
 * is refused.
 */
export interface IStorageUsage {
  usedBytes: number;
  limitBytes: number;
  level: StorageLevel;
}

const LOW_SHARE = 0.8;

export function storageLevel(usedBytes: number, limitBytes: number): StorageLevel {
  if (limitBytes - usedBytes < MAX_FILE_BYTES) {
    return 'full';
  }
  return usedBytes >= limitBytes * LOW_SHARE ? 'low' : 'ok';
}
