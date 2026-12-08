import { ar } from '@/shared/i18n/messages/ar';
import { fr } from '@/shared/i18n/messages/fr';

// Node's own modules, typed here only: the app's tsconfig leaves Node's types out (as in rtl.spec.ts).
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
declare const __dirname: string;

/**
 * A material's unit has one set of words, the web's (`materials.units`): the
 * phone says the same, so a site reads « sac » on both (the tester's pass on
 * the consumptions, D1).
 */
describe('the units of a material', () => {
  it('are said in the web’s words, in French and in Arabic', () => {
    const web = (locale: string) => JSON.parse(readFileSync(join(__dirname, '../../../../web/messages', `${locale}.json`), 'utf8')).materials.units;
    expect(fr.units).toEqual(web('fr'));
    expect(ar.units).toEqual(web('ar'));
  });
});
