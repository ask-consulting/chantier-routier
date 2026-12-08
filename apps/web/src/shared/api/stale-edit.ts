import { ApiError } from './http-client';

/**
 * The API refused a change made on a copy someone else changed since it was
 * opened (409 `form.errors.stale`): the whole form is out of date, not a field.
 */
export function isStaleEdit(caught: unknown): boolean {
  return caught instanceof ApiError && caught.status === 409 && !!caught.fields?.some((f) => f.code === 'form.errors.stale');
}
