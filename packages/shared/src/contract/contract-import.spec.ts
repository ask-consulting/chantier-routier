import { describe, expect, it } from 'vitest';
import { decimalsOf, importColumnOf, parseTypedNumber } from './contract-import';

describe('parseTypedNumber', () => {
  it.each([
    ['1234.5', 1234.5],
    ['1234,5', 1234.5],
    ['1 234,5', 1234.5],
    ['1 234,5', 1234.5],
    ['1 234,500', 1234.5],
    ['1.234,5', 1234.5],
    ['1,234.5', 1234.5],
    ['1,234,567', 1234567],
    ['1.234.567', 1234567],
    ['٥٠', 50],
    ['١٢٣٫٤٥', 123.45],
    ['۱۲۳', 123],
    ['  42  ', 42],
    ['0', 0],
    ['-3', -3],
  ])('reads %j as %d', (typed, expected) => {
    expect(parseTypedNumber(typed)).toBe(expected);
  });

  it.each(['', '   ', 'abc', '12 m3', '1,2,3.4.5', '1e5', '--1', '12,'])('refuses %j', (typed) => {
    expect(parseTypedNumber(typed)).toBeNull();
  });
});

describe('decimalsOf', () => {
  it('counts the decimals a value carries', () => {
    expect(decimalsOf(12)).toBe(0);
    expect(decimalsOf(12.5)).toBe(1);
    expect(decimalsOf(0.125)).toBe(3);
    expect(decimalsOf(0.0005)).toBe(4);
    expect(decimalsOf(1e-7)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('importColumnOf', () => {
  it.each([
    ['N°', 'number'],
    ['N° Prix', 'number'],
    ['Numéro', 'number'],
    ['رقم', 'number'],
    ['Désignation des ouvrages', 'label'],
    ['DESIGNATION', 'label'],
    ['البيان', 'label'],
    ['Unité', 'unit'],
    ['U', 'unit'],
    ['الوحدة', 'unit'],
    ['Qté', 'contractQuantity'],
    ['Quantité', 'contractQuantity'],
    ['الكمية', 'contractQuantity'],
    ['P.U.', 'unitPrice'],
    ['Prix unitaire HT', 'unitPrice'],
    ['سعر الوحدة', 'unitPrice'],
  ])('knows %j as %s', (header, column) => {
    expect(importColumnOf(header)).toBe(column);
  });

  it('knows nothing of a column it does not read', () => {
    expect(importColumnOf('Montant')).toBeNull();
    expect(importColumnOf('Observations')).toBeNull();
  });
});
