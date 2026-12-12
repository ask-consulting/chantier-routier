'use client';

import { ApiError } from '@/shared/api/http-client';
import { subcontractErrorKey, type FormProblem } from '../model/subcontract-form';

/**
 * The problems to show: those found before sending, once a send was tried;
 * else the API's refusal, each under its field — `form` for the rest. A
 * refusal without fields (a network failure, a 500) says « try again ».
 */
export function shownProblems<Field extends string>(
  /** What was sent is held: its fields are closed, there is nothing to correct in them. */
  held: boolean,
  tried: boolean,
  local: FormProblem<Field>[],
  error: unknown,
  fields: readonly Field[],
  /** The API's name of a field, where it differs from the form's: `amendmentReason` is the amendment's `reason`. */
  aliases: Readonly<Record<string, Field>> = {},
): FormProblem<Field | 'form'>[] {
  if (held) {
    return [];
  }
  if (tried && local.length > 0) {
    return local;
  }
  if (!error) {
    return [];
  }
  if (!(error instanceof ApiError) || !error.fields?.length) {
    return [{ field: 'form', key: 'failed' }];
  }
  return error.fields.map((one) => {
    const field = aliases[one.field] ?? (one.field as Field);
    return { field: fields.includes(field) ? field : 'form', key: subcontractErrorKey(one.code) };
  });
}
