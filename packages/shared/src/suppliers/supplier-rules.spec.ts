import { describe, expect, it } from 'vitest';
import { normalizeTaxId } from './supplier-rules';

describe('normalizeTaxId', () => {
  it('drops every space and upper-cases', () => {
    expect(normalizeTaxId(' 1234567 a/m/000 ')).toBe('1234567A/M/000');
  });

  it('makes two spellings of one number equal', () => {
    expect(normalizeTaxId('1234567a/M/000')).toBe(normalizeTaxId('1234567 A / M / 000'));
  });

  it('treats blank as unknown', () => {
    expect(normalizeTaxId('   ')).toBeNull();
    expect(normalizeTaxId('')).toBeNull();
    expect(normalizeTaxId(null)).toBeNull();
    expect(normalizeTaxId(undefined)).toBeNull();
  });
});
