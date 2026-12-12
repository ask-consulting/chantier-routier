import { HSE_LIMITS, Locale } from '@chantia/shared';
import { translate } from '@/shared/i18n/i18n';
import { problemLimit } from '@/features/hse/model/problem-limit';

// Node's own modules, typed here only: the app's tsconfig leaves Node's types out (as in rtl.spec.ts).
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
declare const __dirname: string;

const webErrors = (locale: Locale): Record<string, string> =>
  JSON.parse(readFileSync(join(__dirname, '../../../../web/messages', `${locale}.json`), 'utf8')).hse.form.errors;

/**
 * A report refused on shared's rules says the same on the phone and on the web
 * (front's remark on #722): the words, and `{max}` from shared, never a figure
 * written in. `occurredTooLongAgo` differs on purpose: the phone tells the
 * person who to give it to.
 */
describe('a report’s problems, in the web’s words', () => {
  it.each([Locale.FRENCH, Locale.ARABIC])('%s', (locale) => {
    const web = webErrors(locale);
    for (const key of ['victimsRequired', 'severityRequired', 'occurredInFuture', 'tooManyPhotos']) {
      // A limit shared never has: a figure written in the words instead of `{max}` shows.
      expect(translate(locale, `hse.form.problem.${key}`, { max: 7 })).toBe(web[key]!.replace('{max}', '7'));
    }
  });

  it('each says its own limit, from shared: the photos’, or the victims’', () => {
    expect(problemLimit('hse.form.problem.tooManyPhotos')).toBe(HSE_LIMITS.photosMax);
    expect(problemLimit('hse.form.problem.victimsRequired')).toBe(HSE_LIMITS.victimsMax);
    expect(translate(Locale.FRENCH, 'hse.form.problem.tooManyPhotos', { max: problemLimit('hse.form.problem.tooManyPhotos') })).toBe('6 photos au plus.');
  });
});
