import { ApiError, CHANGE_PASSWORD_ERRORS, PasswordRule } from '@chantia/shared';

const RULES = new Set<string>(Object.values(PasswordRule));
const RULE_CODE = 'form.errors.password.';

/**
 * What went wrong, as a message key — never the API's own words, never what
 * was typed. No answer never comes here: the sign-out follows it
 * (`signOutAfter`), the sign-in screen says the rest.
 */
export function passwordError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'settings.password.errors.failed';
  }
  if (error.status === 429) {
    return 'settings.password.errors.tooMany';
  }
  // A 401 never comes here: the session is over, and `signOutAfter` ends it.
  if (error.status === 400) {
    if ((error.fields ?? []).some((field) => field.code === CHANGE_PASSWORD_ERRORS.currentPasswordWrong)) {
      return 'settings.password.errors.current';
    }
    // The rule the API names, in our words — one of the shared list only.
    const rule = (error.fields ?? []).map((field) => field.code).find((code) => code.startsWith(RULE_CODE))?.slice(RULE_CODE.length);
    return rule && RULES.has(rule) ? `settings.password.broken.${rule}` : 'settings.password.errors.weak';
  }
  return 'settings.password.errors.failed';
}
