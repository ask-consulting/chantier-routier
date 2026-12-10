import { isPlural, Locale, type Messages } from '@chantia/shared';
import { translate } from '@/shared/i18n/i18n';
import { ar } from '@/shared/i18n/messages/ar';

/** Every message of a tree, by its dotted key: a plural is one message. */
function messagesOf(node: Messages, path = ''): [string, string | Record<string, string>][] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string' || isPlural(value) ? [[`${path}${key}`, value as string | Record<string, string>]] : messagesOf(value as Messages, `${path}${key}.`),
  );
}

const SIX = ['zero', 'one', 'two', 'few', 'many', 'other'];
const PLURALS = messagesOf(ar).filter((entry): entry is [string, Record<string, string>] => typeof entry[1] !== 'string');
/** A bare counter beside a label (« الكل · 3 »): a number, no noun to agree with it. */
const COUNTERS = new Set(['worksites.filter.all', 'worksites.filter.late', 'worksites.filter.control', 'worksites.filter.ok']);
/** The word alone, agreeing with a number shown beside it: the unit after « 5 », the team under its figure. */
const WORD_ONLY = new Set(['unitsCounted.bag', 'unitsCounted.piece', 'worksites.detail.assigned', 'equipmentDay.hourWord', 'equipmentDay.literWord']);
/** The names a message fills in, `count` aside: given a value so that only `count` is under test. */
const othersOf = (forms: Record<string, string>) => Object.fromEntries([...Object.values(forms).join(' ').matchAll(/\{(\w+)\}/g)].map(([, name]) => [name!, 'X']));

/**
 * Arabic counts in six forms (CLDR: zero, one, two, few, many, other), as the
 * web's do since #448: « حضيرة وحدة », « زوز حضاير », « 3 حضاير », « 11 حضيرة ».
 * With fewer, a count reads wrong from 11 on, or at 2.
 */
describe('the Arabic plurals', () => {
  it('are found', () => {
    expect(PLURALS.length).toBeGreaterThan(40);
  });

  it.each(PLURALS)('%s has the six forms, none empty', (_key, forms) => {
    expect(Object.keys(forms).sort()).toEqual([...SIX].sort());
    expect(Object.entries(forms).filter(([, text]) => text.trim() === '')).toEqual([]);
  });

  it.each(PLURALS)('%s renders from 0 to 101, the number said from 3 on', (key, forms) => {
    const values = { ...othersOf(forms), count: 0 };
    for (let count = 0; count <= 101; count += 1) {
      const said = translate(Locale.ARABIC, key, { ...values, count });
      expect({ count, said, left: /\{\w+\}/.test(said) }).toEqual({ count, said, left: false });
      if (count >= 3 && !WORD_ONLY.has(key)) {
        expect({ count, said, number: said.includes(String(count)) }).toEqual({ count, said, number: true });
      }
    }
  });

  it('leaves no count outside a plural but the bare counters', () => {
    const counted = messagesOf(ar).filter(([key, value]) => typeof value === 'string' && value.includes('{count}')).map(([key]) => key);
    expect(counted.filter((key) => !COUNTERS.has(key))).toEqual([]);
  });
});
