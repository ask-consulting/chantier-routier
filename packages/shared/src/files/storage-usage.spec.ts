import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES } from './file-type';
import { storageLevel } from './storage-usage';

const LIMIT = 100 * MAX_FILE_BYTES;

describe('how full a company’s space is', () => {
  it.each([
    [0, 'ok'],
    [LIMIT * 0.8 - 1, 'ok'],
    [LIMIT * 0.8, 'low'],
    // The largest file allowed still fits, to the byte; then it does not.
    [LIMIT - MAX_FILE_BYTES, 'low'],
    [LIMIT - MAX_FILE_BYTES + 1, 'full'],
    [LIMIT, 'full'],
    // A limit lowered since.
    [LIMIT + 1, 'full'],
  ])('%d bytes: %s', (used, level) => {
    expect(storageLevel(used, LIMIT)).toBe(level);
  });

  it('is full from the start when the space is smaller than one file', () => {
    expect(storageLevel(0, MAX_FILE_BYTES - 1)).toBe('full');
  });
});
