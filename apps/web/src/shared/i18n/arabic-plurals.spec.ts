import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import ar from '../../../messages/ar.json';

/**
 * Arabic counts in six forms (CLDR: zero, one, two, few, many, other), as the
 * phone writes them: « حضيرة وحدة », « زوز حضاير », « 3 حضاير », « 11 حضيرة ».
 * A count with fewer forms reads wrong from 11 on — or at 2.
 */
const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;

type Tree = { [key: string]: string | Tree };

function messagesOf(tree: Tree, path = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${path}${key}`, value] as [string, string]] : messagesOf(value, `${path}${key}.`),
  );
}

/** The index just past the brace that closes the one opened before `from`. */
function closing(text: string, from: number): number {
  let depth = 1;
  for (let index = from; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}') depth -= 1;
    if (depth === 0) return index + 1;
  }
  throw new Error(`unbalanced braces: ${text}`);
}

/** Every `{name, plural, …}` of a message, nested ones too: its argument and the forms it gives. */
export function pluralsOf(message: string): { argument: string; forms: string[] }[] {
  const found: { argument: string; forms: string[] }[] = [];
  const opening = /\{\s*(\w+)\s*,\s*plural\s*,/g;
  for (let match = opening.exec(message); match; match = opening.exec(message)) {
    const end = closing(message, match.index + 1);
    const body = message.slice(match.index + match[0].length, end - 1);
    const forms: string[] = [];
    for (let index = 0; index < body.length; ) {
      const form = /^\s*(=?\w+)\s*\{/.exec(body.slice(index));
      if (!form) break;
      forms.push(form[1]!);
      index = closing(body, index + form[0].length);
    }
    found.push({ argument: match[1]!, forms });
  }
  return found;
}

/** The word alone, agreeing with a number shown beside it (« 5 كياس »). */
const WORD_ONLY = new Set(['materials.unitsCounted.bag', 'materials.unitsCounted.piece']);

const COUNTED = messagesOf(ar as Tree).filter(([, message]) => /\{\s*count\b/.test(message));

describe('the Arabic counts', () => {
  it('reads the plurals of a message, nested ones too', () => {
    expect(pluralsOf('{count, plural, one {# {x}} other {#}} · {people, plural, zero {a} other {b}}')).toEqual([
      { argument: 'count', forms: ['one', 'other'] },
      { argument: 'people', forms: ['zero', 'other'] },
    ]);
  });

  it('are found', () => {
    expect(COUNTED.length).toBeGreaterThan(30);
  });

  it.each(COUNTED)('%s says its count in the six Arabic forms', (_key, message) => {
    const plurals = pluralsOf(message);
    expect(plurals.map(({ argument }) => argument)).toContain('count');
    for (const { argument, forms } of plurals) {
      // An exact form (`=0`) may come on top of the six, never instead of one.
      expect({ argument, forms: forms.filter((form) => !form.startsWith('=')).sort() }).toEqual({ argument, forms: [...FORMS].sort() });
    }
  });

  it('render from 0 to 101, every form given', () => {
    const errors: string[] = [];
    const t = createTranslator({ locale: 'ar', messages: ar, onError: (error) => errors.push(error.message) }) as (key: string, values: object) => string;
    for (const [key, message] of COUNTED) {
      // Every argument of the message given: only a broken form can fail.
      const others = Object.fromEntries([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((match) => [match[1], 'x']));
      for (const count of [0, 1, 2, 3, 10, 11, 99, 100, 101]) {
        const said = t(key, { ...others, count, people: count });
        expect(said).not.toContain('{');
        expect(said).not.toBe(key);
        // From 3 on the number is said, as on the phone (#451): a form that forgot `#` reads « أيام » alone.
        if (count >= 3 && !WORD_ONLY.has(key)) {
          expect({ key, count, said: said.includes(String(count)) }).toEqual({ key, count, said: true });
        }
      }
    }
    expect(errors).toEqual([]);
  });
});
