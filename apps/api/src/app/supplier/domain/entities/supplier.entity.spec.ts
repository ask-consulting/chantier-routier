import { describe, expect, it } from 'vitest';
import { InvalidSupplierNameException } from '../exceptions/supplier.exceptions';
import { Supplier } from './supplier.entity';

const base = { id: 's-1', organizationId: 'org-1', name: 'Carrière Ben Arous' };

describe('Supplier', () => {
  it('cleans every field: trims, blanks as null, tax id normalized, email lower case', () => {
    const supplier = Supplier.create({
      ...base,
      name: '  Carrière Ben Arous ',
      taxId: ' 1234567 a/m/000 ',
      phone: '   ',
      email: ' Contact@Carriere.TN ',
      address: ' Route de Zaghouan km 12 ',
    });
    expect(supplier.fields).toEqual({
      name: 'Carrière Ben Arous',
      taxId: '1234567A/M/000',
      phone: null,
      email: 'contact@carriere.tn',
      address: 'Route de Zaghouan km 12',
      notes: null,
    });
  });

  it('refuses a blank name, on creation and on change', () => {
    expect(() => Supplier.create({ ...base, name: '   ' })).toThrow(InvalidSupplierNameException);
    expect(() => Supplier.create(base).with({ name: ' ' })).toThrow(InvalidSupplierNameException);
  });

  it('changes only what is given: undefined keeps, null clears', () => {
    const supplier = Supplier.create({ ...base, phone: '71 000 000', notes: 'Paie à 30 jours' });
    const changed = supplier.with({ phone: undefined, notes: null, taxId: '9999999z/a/m/000' });
    expect(changed.fields.phone).toBe('71 000 000');
    expect(changed.fields.notes).toBeNull();
    expect(changed.taxId).toBe('9999999Z/A/M/000');
    expect(changed.id).toBe('s-1');
  });

  it('is deleted by a date, its fields kept', () => {
    const at = new Date('2026-12-04T10:00:00Z');
    const deleted = Supplier.create(base).deleted(at);
    expect(deleted.isDeleted()).toBe(true);
    expect(deleted.deletedAt).toBe(at);
    expect(deleted.name).toBe('Carrière Ben Arous');
  });
});
