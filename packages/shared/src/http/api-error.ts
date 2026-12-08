/** One field the API refused, and why. */
export interface FieldError {
  field: string;
  /** An i18n key, e.g. `form.errors.password.minLength`. */
  code: string;
  message: string;
  /**
   * What the client needs to word `code` itself — a name, a date — when the
   * code alone is not enough: `IEquipmentAlreadyAssigned` for
   * `EQUIPMENT_ERRORS.alreadyAssigned`. Absent on every other code.
   */
  params?: Readonly<Record<string, unknown>>;
}

/**
 * An answer of the API that is not a success, as the web and the mobile app
 * read it: its status, its message, and the fields it refused.
 *
 * Nothing of the request is kept — no headers, no body, no URL with a token
 * in it: an error is logged, shown, sent to a crash report, and a bearer
 * token, a code or a password must never travel with it.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Present when the API rejected specific fields — all of them at once. */
    readonly fields?: FieldError[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
