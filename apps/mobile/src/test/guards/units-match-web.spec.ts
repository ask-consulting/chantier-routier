import { Locale } from '@chantia/shared';
import { pluralForm, translate } from '@/shared/i18n/i18n';
import { ar } from '@/shared/i18n/messages/ar';
import { fr } from '@/shared/i18n/messages/fr';

// Node's own modules, typed here only: the app's tsconfig leaves Node's types out (as in rtl.spec.ts).
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
declare const __dirname: string;

const web = (locale: Locale) => JSON.parse(readFileSync(join(__dirname, '../../../../web/messages', `${locale}.json`), 'utf8')).materials;

/** The web's word for `count`: a plain unit, or the ICU plural's form — `other` failing it. */
function webCounted(locale: Locale, message: string, count: number): string {
  const plural = /^\{count, plural, (.*)\}$/.exec(message);
  if (!plural) {
    return message;
  }
  const forms = Object.fromEntries([...plural[1]!.matchAll(/(\w+) \{([^}]*)\}/g)].map(([, form, word]) => [form!, word!]));
  return forms[pluralForm(locale, count)] ?? forms.other!;
}

/**
 * A material's unit has one set of words, the web's: the phone says the same
 * (the tester's pass on the consumptions, D1). `units` is the name alone, for
 * lists and pickers; `unitsCounted` follows a number and agrees with it.
 */
describe('the units of a material', () => {
  it('are named in the web’s words, in French and in Arabic', () => {
    expect(fr.units).toEqual(web(Locale.FRENCH).units);
    expect(ar.units).toEqual(web(Locale.ARABIC).units);
  });

  it('agree with their number as the web’s do, for every unit and every form', () => {
    for (const locale of Object.values(Locale)) {
      const counted = web(locale).unitsCounted as Record<string, string>;
      expect(Object.keys(locale === Locale.FRENCH ? fr.unitsCounted : ar.unitsCounted).sort()).toEqual(Object.keys(counted).sort());
      for (const [unit, message] of Object.entries(counted)) {
        for (const count of [0, 1, 1.5, 2, 3, 5, 10, 11, 12, 99, 100, 102]) {
          expect([unit, count, translate(locale, `unitsCounted.${unit}`, { count })]).toEqual([unit, count, webCounted(locale, message, count)]);
        }
      }
    }
  });

  it('say « 5 sacs » and « 5 كياس », « 12 كيس »', () => {
    expect(translate(Locale.FRENCH, 'unitsCounted.bag', { count: 1 })).toBe('sac');
    expect(translate(Locale.FRENCH, 'unitsCounted.bag', { count: 5 })).toBe('sacs');
    expect(translate(Locale.ARABIC, 'unitsCounted.bag', { count: 5 })).toBe('كياس');
    expect(translate(Locale.ARABIC, 'unitsCounted.bag', { count: 12 })).toBe('كيس');
  });
});
