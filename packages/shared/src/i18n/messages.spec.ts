import { describe, expect, it } from 'vitest';
import { messageKeys, missingKeys, SHARED_MESSAGES } from './messages';

describe('the shared messages', () => {
  it('say the same keys in French and in Arabic', () => {
    expect(missingKeys(SHARED_MESSAGES.fr, SHARED_MESSAGES.ar)).toEqual({ onlyInFirst: [], onlyInSecond: [] });
  });

  it('name each key by its path, and find what one language lacks', () => {
    expect(messageKeys({ a: { b: 'x' }, c: 'y' })).toEqual(['a.b', 'c']);
    expect(missingKeys({ a: 'x', b: 'y' }, { a: 'x', c: 'z' })).toEqual({ onlyInFirst: ['b'], onlyInSecond: ['c'] });
  });

  it('counts a plural as one key, whatever forms each language uses', () => {
    const fr = { days: { one: '{count} jour', other: '{count} jours' } };
    const ar = { days: { zero: 'لا يوم', one: 'يوم', two: 'يومان', few: '{count} أيام', many: '{count} يوما', other: '{count} يوم' } };
    expect(messageKeys(fr)).toEqual(['days']);
    expect(missingKeys(fr, ar)).toEqual({ onlyInFirst: [], onlyInSecond: [] });
    // Not a plural without `other`, nor with a form that is not one.
    expect(messageKeys({ days: { one: 'x' } })).toEqual(['days.one']);
    expect(messageKeys({ days: { other: 'x', title: 'y' } })).toEqual(['days.other', 'days.title']);
  });
});
