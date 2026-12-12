import { ApiError, HSE_ERRORS, Locale } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { translate } from '@/shared/i18n/i18n';
import { refusalKey } from './model/refusal';

const refused = (status: number, code?: string, field = 'form') =>
  new ApiError(status, 'refused', code === undefined ? undefined : [{ field, code, message: 'refused' }]);

describe('a correction’s or a cancel’s refusal, said as the web says it (#717)', () => {
  it.each([
    [HSE_ERRORS.cancelNeedsReason, 'hse.reasonRequired'],
    [HSE_ERRORS.reasonRequired, 'hse.reasonRequired'],
    [HSE_ERRORS.reasonTooLong, 'hse.reasonTooLong'],
    [HSE_ERRORS.photoRemoved, 'hse.photoRemoved'],
    [HSE_ERRORS.victimNotOnWorksite, 'hse.victimNotOnWorksite'],
    [HSE_ERRORS.victimsRequired, 'hse.form.problem.victimsRequired'],
    [HSE_ERRORS.severityRequired, 'hse.form.problem.severityRequired'],
    [HSE_ERRORS.occurredInFuture, 'hse.form.problem.occurredInFuture'],
    [HSE_ERRORS.occurredTooLongAgo, 'hse.tooOld'],
    [HSE_ERRORS.tooManyPhotos, 'hse.form.problem.tooManyPhotos'],
  ])('400 %s: its own words', (code, key) => {
    expect(refusalKey(refused(400, code), 'correctForm')).toBe(key);
    for (const locale of [Locale.FRENCH, Locale.ARABIC]) {
      expect(translate(locale, key)).not.toBe(key);
    }
  });

  it('a 400 with a code this phone does not know, or none: « a field is not valid », never a raw code', () => {
    expect(refusalKey(refused(400, 'hse.errors.somethingNew'), 'correctForm')).toBe('hse.invalid');
    expect(refusalKey(refused(400), 'cancelForm')).toBe('hse.invalid');
  });

  it.each([
    ['form.errors.stale', HSE_ERRORS.stale],
    ['no code', undefined],
    ['a code unknown', 'hse.errors.alreadyCancelled'],
  ])('every 409 — %s — is a change in between: read again', (_, code) => {
    expect(refusalKey(refused(409, code, 'updatedAt'), 'correctForm')).toBe('hse.stale');
    expect(refusalKey(refused(409, code), 'cancelForm')).toBe('hse.stale');
  });

  it('a 404 is said alike whatever its cause — unknown, another worksite’s, another company’s — the form’s own failure', () => {
    expect(refusalKey(refused(404), 'correctForm')).toBe('hse.correctForm.failed');
    expect(refusalKey(refused(404, 'notFound'), 'correctForm')).toBe('hse.correctForm.failed');
    expect(refusalKey(refused(404), 'cancelForm')).toBe('hse.cancelForm.failed');
  });

  it('no answer, or a server error: perhaps done, never « not done »', () => {
    for (const error of [new NetworkError(false), new NetworkError(true), refused(500), refused(503), refused(408)]) {
      expect(refusalKey(error, 'cancelForm')).toBe('hse.noAnswer');
    }
  });
});
