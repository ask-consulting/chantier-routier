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
});
