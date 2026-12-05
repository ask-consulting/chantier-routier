import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateSupplierDto, UpdateSupplierDto } from './supplier.dto';

const errorsOn = (type: new () => object, body: object): string[] =>
  validateSync(plainToInstance(type, body)).flatMap(function walk(error): string[] {
    return error.children?.length ? error.children.flatMap(walk).map((path) => `${error.property}.${path}`) : [error.property];
  });
const RLO = '\u202E';
const ALM = '\u061C';
const LS = '\u2028';

describe('a supplier’s name and texts', () => {
  it('take a name in Arabic or Latin letters, and notes over lines', () => {
    expect(errorsOn(CreateSupplierDto, { name: 'مقطع بن عروس', notes: 'Livre le matin.\nPaiement à 30 jours.' })).toEqual([]);
  });

  it('refuse a blank name, and what hides or turns the text around', () => {
    expect(errorsOn(CreateSupplierDto, { name: '  ' })).toEqual(['name']);
    expect(errorsOn(CreateSupplierDto, { name: `Carrière${RLO}` })).toEqual(['name']);
    expect(errorsOn(CreateSupplierDto, { name: 'Carrière', taxId: `123${ALM}` })).toEqual(['taxId']);
    expect(errorsOn(CreateSupplierDto, { name: 'Carrière', address: `Route${LS}de Tunis` })).toEqual(['address']);
    expect(errorsOn(UpdateSupplierDto, { notes: `ok${RLO}` })).toEqual(['notes']);
  });
});
