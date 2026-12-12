import { describe, expect, it } from 'vitest';
import { machineName, pickerLabels, supplierDetail } from './naming';

describe('names that tell one from another', () => {
  it('a machine by its fleet number, when it has one', () => {
    expect(machineName({ designation: 'Niveleuse', fleetNumber: 'NIV-2' })).toBe('Niveleuse · NIV-2');
    expect(machineName({ designation: 'Niveleuse', fleetNumber: null })).toBe('Niveleuse');
  });

  it('adds what is known only to a name read twice', () => {
    const suppliers = [
      { name: 'Carrière', taxId: '1234567A', phone: '71 000 000' },
      { name: ' carrière', taxId: null, phone: '71 000 001' },
      { name: 'Carrière', taxId: null, phone: null },
      { name: 'Ciments', taxId: '7654321B', phone: null },
    ];
    expect(pickerLabels(suppliers, (one) => one.name, supplierDetail)).toEqual(['Carrière · 1234567A', ' carrière · 71 000 001', 'Carrière', 'Ciments']);
  });
});
