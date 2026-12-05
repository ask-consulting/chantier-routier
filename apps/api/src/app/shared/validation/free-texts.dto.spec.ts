import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { RecordAttendanceDto } from '../../attendance/presentation/dto/attendance.dto';
import {
  CorrectQuantityDto,
  CreateContractItemDto,
  RecordQuantityDto,
  UpdateContractItemDto,
} from '../../contract/presentation/contract.dto';
import { CreateOrganizationPlanDto, PlanSubtaskDto, UpdateOrganizationPlanDto } from '../../plan-library/presentation/dto/organization-plan.dto';
import { ChangeRateDto } from '../../planning/presentation/dto/task-team.dto';

/**
 * The other words kept and shown to others: the reasons of a correction or
 * of a new rate, the items of a contract and the notes of what was done,
 * the names of a company's plans. The same rule as every text: Arabic and
 * Latin alike, notes and reasons over lines — nothing hidden, nothing that
 * turns the text around.
 *
 * Only the texts are looked at: the other fields keep their own rules.
 */
const errorsOn = (type: new () => object, body: object, texts: readonly string[]): string[] =>
  validateSync(plainToInstance(type, body))
    .map((error) => error.property)
    .filter((property) => texts.includes(property))
    .sort();
const RLO = '\u202E';
const ALM = '\u061C';
const LS = '\u2028';
const NUL = '\u0000';

describe('the reasons of a correction and of a new rate', () => {
  it('take Arabic and Latin, over lines, and stay optional', () => {
    expect(errorsOn(RecordAttendanceDto, { present: true, reason: 'Arrivé à 9 h.\nOublié au pointage — نسي' }, ['reason'])).toEqual([]);
    expect(errorsOn(RecordAttendanceDto, { present: true }, ['reason'])).toEqual([]);
    expect(errorsOn(ChangeRateDto, { rate: 60, reason: 'Nouvelle grille\n2027' }, ['reason'])).toEqual([]);
    expect(errorsOn(ChangeRateDto, { rate: 60 }, ['reason'])).toEqual([]);
  });

  it('refuse what hides or turns them around, and keep their length', () => {
    expect(errorsOn(RecordAttendanceDto, { present: true, reason: `Oubli${RLO}` }, ['reason'])).toEqual(['reason']);
    expect(errorsOn(RecordAttendanceDto, { present: true, reason: `Oubli${NUL}` }, ['reason'])).toEqual(['reason']);
    expect(errorsOn(RecordAttendanceDto, { present: true, reason: 'x'.repeat(201) }, ['reason'])).toEqual(['reason']);
    expect(errorsOn(ChangeRateDto, { rate: 60, reason: `Grille${LS}2027` }, ['reason'])).toEqual(['reason']);
  });
});

describe('a contract’s items and quantities', () => {
  const texts = ['number', 'label', 'unit'];

  it('take Arabic and Latin, notes and reasons over lines', () => {
    expect(errorsOn(CreateContractItemDto, { number: '3.1', label: 'Couche de base — طبقة أساس', unit: 'm3', contractQuantity: 10 }, texts)).toEqual([]);
    expect(errorsOn(RecordQuantityDto, { doneOn: '2026-12-01', quantity: 5, note: 'PK 12+300.\nTemps sec.' }, ['note'])).toEqual([]);
    expect(errorsOn(CorrectQuantityDto, { doneOn: '2026-12-01', quantity: 5, reason: 'Métré refait.\nVoir photo.' }, ['reason'])).toEqual([]);
  });

  it('refuse what hides or turns them around, a line break in a number, a label or a unit, and a blank reason', () => {
    expect(errorsOn(CreateContractItemDto, { number: `3.1${RLO}`, label: `Couche${ALM}`, unit: 'm\n3', contractQuantity: 10 }, texts)).toEqual(
      texts.slice().sort(),
    );
    expect(errorsOn(UpdateContractItemDto, { label: `Bordures${NUL}` }, texts)).toEqual(['label']);
    expect(errorsOn(RecordQuantityDto, { doneOn: '2026-12-01', quantity: 5, note: `ok${RLO}` }, ['note'])).toEqual(['note']);
    expect(errorsOn(CorrectQuantityDto, { doneOn: '2026-12-01', quantity: 5, reason: '  ' }, ['reason'])).toEqual(['reason']);
    expect(errorsOn(CorrectQuantityDto, { doneOn: '2026-12-01', quantity: 5, reason: `Refait${LS}` }, ['reason'])).toEqual(['reason']);
  });

  it('keep their lengths', () => {
    expect(errorsOn(CreateContractItemDto, { number: 'x'.repeat(31), label: 'x'.repeat(501), unit: 'x'.repeat(13), contractQuantity: 10 }, texts)).toEqual(
      texts.slice().sort(),
    );
  });
});

describe('a company’s plans', () => {
  it('take a name and labels in Arabic or Latin, never blank, on one line', () => {
    expect(errorsOn(CreateOrganizationPlanDto, { name: 'Route neuve — طريق جديدة' }, ['name'])).toEqual([]);
    expect(errorsOn(PlanSubtaskDto, { label: 'Terrassements' }, ['label'])).toEqual([]);
    expect(errorsOn(PlanSubtaskDto, { label: '  ' }, ['label'])).toEqual(['label']);
    expect(errorsOn(PlanSubtaskDto, { label: `Terrassements${RLO}` }, ['label'])).toEqual(['label']);
    expect(errorsOn(CreateOrganizationPlanDto, { name: 'Route\nneuve' }, ['name'])).toEqual(['name']);
    expect(errorsOn(UpdateOrganizationPlanDto, { name: `Route${ALM}` }, ['name'])).toEqual(['name']);
    expect(errorsOn(UpdateOrganizationPlanDto, { name: 'x'.repeat(121) }, ['name'])).toEqual(['name']);
  });
});
