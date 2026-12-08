import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CONTRACT_QUANTITY_MAX, CONTRACT_UNIT_PRICE_MAX } from '@chantia/shared';
import { ContractImportOptionsDto, CreateContractItemDto, GetQuantitiesDto, RecordQuantityDto, TaskContractItemShareDto, TaskOwnMeasureDto, UpdateContractItemDto, UpdateTaskOwnMeasureDto } from './contract.dto';

const errorsOn = (dto: object) => validateSync(dto).map((error) => error.property);
/** As the global pipe validates: a field the DTO does not declare is refused. */
const strictErrorsOn = (dto: object) =>
  validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).map((error) => error.property);
const done = { doneOn: '2026-12-04', quantity: 230 };
const item = { number: '3.2.1', label: 'Grave', unit: 'm3', contractQuantity: 1850 };

describe('contract DTOs', () => {
  it('takes an item without a price, a price and a quantity up to the schedule’s bounds, not beyond', () => {
    expect(errorsOn(plainToInstance(CreateContractItemDto, item))).toEqual([]);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, unitPrice: CONTRACT_UNIT_PRICE_MAX }))).toEqual([]);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, unitPrice: CONTRACT_UNIT_PRICE_MAX + 1 }))).toEqual([
      'unitPrice',
    ]);
    expect(errorsOn(plainToInstance(UpdateContractItemDto, { unitPrice: CONTRACT_UNIT_PRICE_MAX + 1 }))).toEqual(['unitPrice']);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, contractQuantity: CONTRACT_QUANTITY_MAX }))).toEqual([]);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, contractQuantity: CONTRACT_QUANTITY_MAX + 1 }))).toEqual([
      'contractQuantity',
    ]);
    expect(errorsOn(plainToInstance(UpdateContractItemDto, { contractQuantity: CONTRACT_QUANTITY_MAX + 1 }))).toEqual([
      'contractQuantity',
    ]);
  });

  it('reads an import’s sheet and quantity column from the query as whole numbers from 0, or none', () => {
    const options = plainToInstance(ContractImportOptionsDto, { sheet: '2', quantityColumn: '5' });
    expect(strictErrorsOn(options)).toEqual([]);
    expect(options).toEqual({ sheet: 2, quantityColumn: 5 });
    expect(strictErrorsOn(plainToInstance(ContractImportOptionsDto, {}))).toEqual([]);
    expect(strictErrorsOn(plainToInstance(ContractImportOptionsDto, { sheet: '-1', quantityColumn: '1.5' }))).toEqual(['sheet', 'quantityColumn']);
    expect(strictErrorsOn(plainToInstance(ContractImportOptionsDto, { sheet: 'Bordereau' }))).toEqual(['sheet']);
    expect(strictErrorsOn(plainToInstance(ContractImportOptionsDto, { lot: '1' }))).toEqual(['lot']);
  });

  it('reads includeZeroRows from the query as « true » or « false » only — anything else refused, never read as false', () => {
    expect(plainToInstance(ContractImportOptionsDto, { includeZeroRows: 'true' })).toEqual({ includeZeroRows: true });
    expect(plainToInstance(ContractImportOptionsDto, { includeZeroRows: 'false' })).toEqual({ includeZeroRows: false });
    for (const value of ['1', 'yes', 'TRUE', '']) {
      expect(strictErrorsOn(plainToInstance(ContractImportOptionsDto, { includeZeroRows: value })), value).toEqual(['includeZeroRows']);
    }
  });

  it('keeps quantities to three decimals and words to their length', () => {
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, contractQuantity: 1.2345 }))).toEqual(['contractQuantity']);
    expect(errorsOn(plainToInstance(CreateContractItemDto, { ...item, number: 'x'.repeat(31) }))).toEqual(['number']);
  });

  it('takes a quantity above zero, to three decimals, with a stretch in whole metres', () => {
    expect(strictErrorsOn(plainToInstance(RecordQuantityDto, { ...done, pkStartM: 1200, pkEndM: 1650, note: 'x' }))).toEqual([]);
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, quantity: 0 }))).toEqual(['quantity']);
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, quantity: -1 }))).toEqual(['quantity']);
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, quantity: 1.2345 }))).toEqual(['quantity']);
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, pkStartM: 1.5 }))).toEqual(['pkStartM']);
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, pkEndM: -1 }))).toEqual(['pkEndM']);
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, doneOn: '04/12/2026' }))).toEqual(['doneOn']);
  });

  it('caps the note, and refuses a field it does not know', () => {
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, note: 'x'.repeat(2000) }))).toEqual([]);
    expect(errorsOn(plainToInstance(RecordQuantityDto, { ...done, note: 'x'.repeat(2001) }))).toEqual(['note']);
    expect(strictErrorsOn(plainToInstance(RecordQuantityDto, { ...done, enteredById: 'someone' }))).toEqual(['enteredById']);
  });

  it('narrows the list by ids only', () => {
    expect(strictErrorsOn(plainToInstance(GetQuantitiesDto, {}))).toEqual([]);
    expect(strictErrorsOn(plainToInstance(GetQuantitiesDto, { taskId: 'not-an-id' }))).toEqual(['taskId']);
    expect(strictErrorsOn(plainToInstance(GetQuantitiesDto, { worksiteId: '5b7e3a0e-6c3f-4c55-9f3f-2a1d1f0a9b11' }))).toEqual([
      'worksiteId',
    ]);
  });

  it('takes a crew’s daily rate above 0, to the thousandth — or none', () => {
    const share = (dailyRate: unknown) =>
      errorsOn(plainToInstance(TaskContractItemShareDto, { contractItemId: '5b7e3a0e-6c3f-4c55-9f3f-2a1d1f0a9b11', plannedQuantity: 600, dailyRate }));
    expect(share(undefined)).toEqual([]);
    expect(share(null)).toEqual([]);
    expect(share(250.5)).toEqual([]);
    expect(share(0.001)).toEqual([]);
    expect(share(0)).toEqual(['dailyRate']);
    expect(share(-5)).toEqual(['dailyRate']);
    expect(share(0.0001)).toEqual(['dailyRate']);
    expect(share(CONTRACT_QUANTITY_MAX + 1)).toEqual(['dailyRate']);
    expect(share('250')).toEqual(['dailyRate']);
  });

  it('takes a task’s own quantity above 0, to the thousandth and the schedule’s bound, in a unit as an item’s', () => {
    const measure = { unit: 'ml', plannedQuantity: 120.5 };
    expect(strictErrorsOn(plainToInstance(TaskOwnMeasureDto, measure))).toEqual([]);
    expect(errorsOn(plainToInstance(TaskOwnMeasureDto, { ...measure, plannedQuantity: 0 }))).toEqual(['plannedQuantity']);
    expect(errorsOn(plainToInstance(TaskOwnMeasureDto, { ...measure, plannedQuantity: 1.0001 }))).toEqual(['plannedQuantity']);
    expect(errorsOn(plainToInstance(TaskOwnMeasureDto, { ...measure, plannedQuantity: CONTRACT_QUANTITY_MAX + 1 }))).toEqual(['plannedQuantity']);
    expect(errorsOn(plainToInstance(TaskOwnMeasureDto, { ...measure, unit: 'x'.repeat(13) }))).toEqual(['unit']);
    expect(errorsOn(plainToInstance(TaskOwnMeasureDto, { plannedQuantity: 1 }))).toEqual(['unit']);
    // Never a price, nor an item to point at.
    expect(strictErrorsOn(plainToInstance(TaskOwnMeasureDto, { ...measure, unitPrice: 1 }))).toEqual(['unitPrice']);
    expect(strictErrorsOn(plainToInstance(UpdateTaskOwnMeasureDto, { plannedQuantity: 3 }))).toEqual([]);
    expect(errorsOn(plainToInstance(UpdateTaskOwnMeasureDto, { plannedQuantity: -1 }))).toEqual(['plannedQuantity']);
  });

  it('refuses null for a field of a change — left out changes nothing, sent is checked', () => {
    expect(errorsOn(plainToInstance(UpdateTaskOwnMeasureDto, { plannedQuantity: null }))).toEqual(['plannedQuantity']);
    expect(errorsOn(plainToInstance(UpdateTaskOwnMeasureDto, { unit: null }))).toEqual(['unit']);
    expect(errorsOn(plainToInstance(UpdateTaskOwnMeasureDto, {}))).toEqual([]);
    for (const field of ['number', 'label', 'unit', 'unitPrice', 'contractQuantity']) {
      expect(errorsOn(plainToInstance(UpdateContractItemDto, { [field]: null }))).toEqual([field]);
    }
  });

  it('takes no blank unit for a task’s own quantity', () => {
    for (const unit of ['', '   ']) {
      expect(errorsOn(plainToInstance(TaskOwnMeasureDto, { unit, plannedQuantity: 1 }))).toEqual(['unit']);
      expect(errorsOn(plainToInstance(UpdateTaskOwnMeasureDto, { unit }))).toEqual(['unit']);
    }
  });
});
