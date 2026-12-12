import { isUUID } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { keyedId } from './keyed-id';

describe('keyedId', () => {
  it('gives the same valid UUID for the same key, another for another kind, company or key', () => {
    const id = keyedId('purchase-order', 'org', 'key');
    expect(keyedId('purchase-order', 'org', 'key')).toBe(id);
    expect(isUUID(id, 5)).toBe(true);
    const others = [keyedId('supplier', 'org', 'key'), keyedId('purchase-order', 'org-2', 'key'), keyedId('purchase-order', 'org', 'key-2')];
    expect(new Set([id, ...others]).size).toBe(4);
  });
});
