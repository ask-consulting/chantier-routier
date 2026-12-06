/**
 * What a password form shows of the policy, apart from the policy itself: the
 * policy carries a blocklist of common passwords (~85 KB) that only the API
 * needs. Exported from the main entry; the checks stay in
 * `@chantia/shared/security`.
 */

/** Default floor when no configuration says otherwise. */
export const DEFAULT_MIN_PASSWORD_LENGTH = 10;

/**
 * The rules a password must satisfy. The value doubles as the suffix of the
 * client-facing error code (`form.errors.password.<rule>`), so the web and mobile
 * forms can translate each failure without a mapping table of their own.
 */
export enum PasswordRule {
  MIN_LENGTH = 'minLength',
  UPPERCASE = 'uppercase',
  LOWERCASE = 'lowercase',
  DIGIT = 'digit',
  SPECIAL = 'special',
  /** Built on one of the 10 000 most-used passwords. */
  COMMON = 'common',
  /** Contains the account's own email, name, or the organisation's. */
  CONTEXTUAL = 'contextual',
}
