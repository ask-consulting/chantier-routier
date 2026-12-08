import { describe, expect, it } from 'vitest';
import { CONTRACT_QUANTITY_MAX, CONTRACT_UNIT_PRICE_MAX } from './contract-rules';
import { contractTotals, isKnownUnit, unitKey } from './contract-totals';

describe('contractTotals', () => {
  it('adds each line rounded to the millime, then the VAT on the whole amount, half up', () => {
    // 1.5 × 0.333 DT = 0.4995 → 0.500 ; 2 × 1.001 DT = 2.002 ; 2.502 DT × 19 % = 0.47538 → 0.475
    expect(contractTotals([{ contractQuantity: 1.5, unitPrice: 333 }, { contractQuantity: 2, unitPrice: 1001 }], 190)).toEqual({ exclTax: 2502, vat: 475, inclTax: 2977 });
    // Each line rounded before the sum: two lines of half a millime are 1 + 1, not 0.5 + 0.5 rounded once.
    expect(contractTotals([{ contractQuantity: 0.5, unitPrice: 1 }, { contractQuantity: 0.5, unitPrice: 1 }], null).exclTax).toBe(2);
    // The VAT on the whole, not line by line: 2 lines of 0.5 millime of VAT each give 1, not 0 + 0 nor 1 + 1.
    expect(contractTotals([{ contractQuantity: 1, unitPrice: 5 }, { contractQuantity: 1, unitPrice: 5 }], 100)).toEqual({ exclTax: 10, vat: 1, inclTax: 11 });
  });

  it('takes a tender of 700 000 DT excluding tax to 833 000 DT with 19 %', () => {
    expect(contractTotals([{ contractQuantity: 1000, unitPrice: 700_000 }], 190)).toEqual({ exclTax: 700_000_000, vat: 133_000_000, inclTax: 833_000_000 });
  });

  it('gives the amount excluding tax alone without a VAT rate, or with one out of bounds', () => {
    for (const rate of [null, -1, 1001, 1.5]) {
      expect(contractTotals([{ contractQuantity: 2, unitPrice: 1000 }], rate)).toEqual({ exclTax: 2000, vat: null, inclTax: null });
    }
  });

  it('gives nothing when a line has no price — a total of the priced lines only would mislead', () => {
    expect(contractTotals([{ contractQuantity: 2, unitPrice: 1000 }, { contractQuantity: 1 }], 190)).toEqual({ exclTax: null, vat: null, inclTax: null });
    expect(contractTotals([], 190)).toEqual({ exclTax: 0, vat: 0, inclTax: 0 });
  });

  it('stays exact at the bounds of 2 000 lines, and gives nothing past what adds up exactly', () => {
    const line = { contractQuantity: CONTRACT_QUANTITY_MAX, unitPrice: CONTRACT_UNIT_PRICE_MAX };
    const one = contractTotals([line], 0);
    expect(one.exclTax).toBe(CONTRACT_QUANTITY_MAX * CONTRACT_UNIT_PRICE_MAX);
    expect(contractTotals(Array.from({ length: 2000 }, () => line), 190)).toEqual({ exclTax: null, vat: null, inclTax: null });
  });
});

describe('isKnownUnit', () => {
  it('knows the units of a schedule however they are written, French and Arabic', () => {
    for (const unit of ['m²', 'M2', 'm 2', 'ML', 'm.l', 'Ens', 'FF', 'Forfait', 'unité', 'U', 'kg', 'T', 'm³', 'م²', 'م.ط', 'كغ', 'طن', 'وحدة', 'جملي', 'م3']) {
      expect(isKnownUnit(unit), unit).toBe(true);
    }
  });

  it('knows every unit the web proposes itself, as it labels them', () => {
    for (const unit of ['t', 'm³', 'm²', 'm', 'kg', 'L', 'sac', 'u']) {
      expect(isKnownUnit(unit), unit).toBe(true);
    }
  });

  it('reads Arabic-Indic digits as 0–9: « م٢ » is « م2 », « م۳ » is « م3 »', () => {
    expect(unitKey('م\u0662')).toBe(unitKey('م2'));
    expect(unitKey('م\u06F3')).toBe(unitKey('م3'));
    expect(isKnownUnit('م\u0662')).toBe(true);
    expect(unitKey('\u0660\u0669')).toBe('09');
  });

  it('does not know a unit off the list: kept as written, with a warning', () => {
    for (const unit of ['palette', 'm4', '']) {
      expect(isKnownUnit(unit), unit).toBe(false);
    }
  });

  it('compares « m² » and « m2 » alike', () => {
    expect(unitKey('m²')).toBe(unitKey('m2'));
    expect(unitKey('م³')).toBe(unitKey('م3'));
  });
});
