import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CONTRACT_QUANTITY_MAX } from '@chantia/shared';
import { AdjustMeasurementLineDto, CreateMeasurementStatementDto, OfflineSignatureDto, ReturnMeasurementStatementDto } from './measurement.dto';

const errorsOn = (dto: object) => validateSync(dto).map((error) => error.property);

describe('measurement DTOs', () => {
  it('takes a period end as a day', () => {
    expect(errorsOn(plainToInstance(CreateMeasurementStatementDto, { periodEnd: '2026-11-30' }))).toEqual([]);
    expect(errorsOn(plainToInstance(CreateMeasurementStatementDto, { periodEnd: '30/11/2026' }))).toEqual(['periodEnd']);
  });

  it('takes a deduction, to the thousandth, with the version read', () => {
    const line = (body: object) => errorsOn(plainToInstance(AdjustMeasurementLineDto, { version: 1, quantity: 10, ...body }));
    expect(line({ quantity: -50.125, note: 'reprise' })).toEqual([]);
    expect(line({ quantity: 0.0001 })).toEqual(['quantity']);
    expect(line({ quantity: CONTRACT_QUANTITY_MAX + 1 })).toEqual(['quantity']);
    expect(line({ quantity: -CONTRACT_QUANTITY_MAX - 1 })).toEqual(['quantity']);
    expect(line({ version: 0 })).toEqual(['version']);
    expect(line({ version: undefined })).toEqual(['version']);
  });

  it('asks a reason that says something to take a statement back', () => {
    expect(errorsOn(plainToInstance(ReturnMeasurementStatementDto, { version: 2, reason: 'à revoir' }))).toEqual([]);
    expect(errorsOn(plainToInstance(ReturnMeasurementStatementDto, { version: 2, reason: '   ' }))).toEqual(['reason']);
  });

  it('asks the signer’s name and why for an offline signature — a plain name', () => {
    const signature = (body: object) =>
      errorsOn(plainToInstance(OfflineSignatureDto, { version: 3, signerName: 'Sami Trabelsi', reason: 'visé sur papier', ...body }));
    expect(signature({})).toEqual([]);
    expect(signature({ signerName: '  ' })).toEqual(['signerName']);
    expect(signature({ reason: '' })).toEqual(['reason']);
    expect(signature({ signerName: 'Sami\u202Eilsebart' })).toEqual(['signerName']);
    expect(signature({ signerName: 'Sami\u2066T\u2069' })).toEqual(['signerName']);
    expect(signature({ signerName: 'Sami\u0007' })).toEqual(['signerName']);
    expect(signature({ signerName: 'سامي الطرابلسي' })).toEqual([]);
  });

  it('refuses a mark that turns the text around in every reason and note — and keeps their line breaks', () => {
    const rlo = '\u202E';
    const alm = '\u061C';
    expect(errorsOn(plainToInstance(ReturnMeasurementStatementDto, { version: 2, reason: `à revoir${rlo}` }))).toEqual(['reason']);
    expect(errorsOn(plainToInstance(OfflineSignatureDto, { version: 3, signerName: 'Sami Trabelsi', reason: `papier${alm}` }))).toEqual(['reason']);
    expect(errorsOn(plainToInstance(AdjustMeasurementLineDto, { version: 1, quantity: 10, note: `métré${rlo}` }))).toEqual(['note']);
    expect(
      errorsOn(plainToInstance(AdjustMeasurementLineDto, { version: 1, quantity: 10, note: 'métré contradictoire\nlu en réunion' })),
    ).toEqual([]);
    expect(errorsOn(plainToInstance(ReturnMeasurementStatementDto, { version: 2, reason: 'à revoir :\n- article 3.1' }))).toEqual([]);
  });

  it('takes the signer’s name as any person’s name: a hundred characters at most', () => {
    const signature = (signerName: string) =>
      errorsOn(plainToInstance(OfflineSignatureDto, { version: 3, signerName, reason: 'visé sur papier' }));
    expect(signature('S'.repeat(100))).toEqual([]);
    expect(signature('S'.repeat(101))).toEqual(['signerName']);
    expect(signature('Sami' + '\u2028' + 'Trabelsi')).toEqual(['signerName']);
  });
});
