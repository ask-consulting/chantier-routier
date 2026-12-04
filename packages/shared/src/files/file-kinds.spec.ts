import { describe, expect, it } from 'vitest';
import { FILE_KINDS, isFileKind, isFreeFileKind } from './file-kinds';

describe('file kinds', () => {
  it('knows the kinds, and nothing else — not even what an object inherits', () => {
    expect(Object.keys(FILE_KINDS)).toEqual(['site_photo', 'plan', 'report']);
    expect(isFileKind('plan')).toBe(true);
    expect(isFileKind('contract')).toBe(false);
    expect(isFileKind('toString')).toBe(false);
    expect(isFileKind(undefined)).toBe(false);
  });

  it('serves the free kinds directly, and nothing unknown', () => {
    expect(isFreeFileKind('site_photo')).toBe(true);
    expect(isFreeFileKind('delivery_note')).toBe(false);
  });
});
