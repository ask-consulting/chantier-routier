import { describe, expect, it } from 'vitest';
import { formatPk, parsePk } from './pk';

describe('points kilométriques', () => {
  it('reads a PK as the site writes it', () => {
    expect(parsePk('1+200')).toBe(1200);
    expect(parsePk(' 12 + 050 ')).toBe(12_050);
    expect(parsePk('0+5')).toBe(5);
    expect(parsePk('1200')).toBeNull();
    expect(parsePk('1+2000')).toBeNull();
    expect(parsePk('20000+000')).toBeNull();
  });

  it('writes it back with three digits of metres', () => {
    expect(formatPk(1200)).toBe('1+200');
    expect(formatPk(5)).toBe('0+005');
    expect(formatPk(12_050)).toBe('12+050');
    expect(parsePk(formatPk(2350))).toBe(2350);
  });
});
