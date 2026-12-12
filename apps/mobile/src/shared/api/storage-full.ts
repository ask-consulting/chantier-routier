import { ApiError, STORAGE_QUOTA_EXCEEDED } from '@chantia/shared';

/** What an entry held because the company's space for files is full says on its row, and is kept under: its photos stay on the phone, sent again when the person asks. */
export const STORAGE_FULL_NOTE = 'storageFull.note';

export const isStorageFull = (error: unknown) => error instanceof ApiError && error.status === 409 && (error.fields ?? []).some((field) => field.code === STORAGE_QUOTA_EXCEEDED);
