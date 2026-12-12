import { STORAGE_QUOTA_EXCEEDED } from '@chantia/shared';
import { ApiError } from './http-client';

/** A file refused for want of room in the company's space: kept, and sent again once room is made — not the file's fault. */
export const isStorageFull = (error: unknown): boolean =>
  error instanceof ApiError && (error.fields ?? []).some((field) => field.code === STORAGE_QUOTA_EXCEEDED);
