import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CONTRACT_UNIT_PRICE_MAX } from '@chantia/shared';
import { CreateContractItemDto, UpdateContractItemDto } from './contract.dto';

const errorsOn = (dto: object) => validateSync(dto).map((error) => error.property);
const item = { number: '3.2.1', label: 'Grave', unit: 'm3', contractQuantity: 1850 };

describe('contract DTOs', () => {
  it('takes an item without a price, and a price up to a trillion millimes, not beyond', () => {
    expect(errorsOn(plainToInstance(CreateContractItemDto, item))).toEqual([]);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, unitPrice: CONTRACT_UNIT_PRICE_MAX }))).toEqual([]);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, unitPrice: CONTRACT_UNIT_PRICE_MAX + 1 }))).toEqual([
      'unitPrice',
    ]);
    expect(errorsOn(plainToInstance(UpdateContractItemDto, { unitPrice: CONTRACT_UNIT_PRICE_MAX + 1 }))).toEqual(['unitPrice']);
  });

  it('keeps quantities to three decimals and words to their length', () => {
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, contractQuantity: 1.2345 }))).toEqual(['contractQuantity']);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, number: 'x'.repeat(31) }))).toEqual(['number']);
  });
});
