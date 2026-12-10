import { describe, expect, it } from 'vitest';
import { MeasurementStatus } from '../enums/measurement.enums';
import { earliestPeriodEnd, keepsAtLeastNothing, lineNeedsNote, nextPeriodStart, PERIOD_FLOOR, proposedQuantity, visibleStatuses, forOutsideParty } from './measurement-rules';
import { SignatureMode } from '../enums/measurement.enums';
import type { IMeasurementStatement } from '../interfaces/measurement.interface';

describe('measurement rules', () => {
  it('proposes what is done to the end, less what signed statements kept — to the thousandth', () => {
    expect(proposedQuantity(1200, 800)).toBe(400);
    expect(proposedQuantity(0.3, 0.1)).toBe(0.2);
  });

  it('proposes a negative quantity when an entry was cut after its period was signed', () => {
    expect(proposedQuantity(750, 800)).toBe(-50);
  });

  it('asks why when a line parts from the proposal, or deducts', () => {
    expect(lineNeedsNote(400, 400)).toBe(false);
    expect(lineNeedsNote(0.1 + 0.2, 0.3)).toBe(false);
    expect(lineNeedsNote(380, 400)).toBe(true);
    expect(lineNeedsNote(-50, -50)).toBe(true);
  });

  it('never keeps less than nothing of an item, all statements together', () => {
    expect(keepsAtLeastNothing(800, -50)).toBe(true);
    expect(keepsAtLeastNothing(800, -800)).toBe(true);
    expect(keepsAtLeastNothing(800, -800.001)).toBe(false);
    expect(keepsAtLeastNothing(0, -1)).toBe(false);
  });

  it('starts a period the day after the last one, across a month and a year', () => {
    const first = { worksiteStart: '2026-03-01', firstEntry: null, periodEnd: '2026-03-31' };
    expect(nextPeriodStart('2026-03-31', first)).toBe('2026-04-01');
    expect(nextPeriodStart('2026-12-31', first)).toBe('2027-01-01');
    expect(nextPeriodStart('2028-02-28', first)).toBe('2028-02-29');
  });

  it('starts the first with the worksite, else its first entry, else its own last day', () => {
    expect(nextPeriodStart(null, { worksiteStart: '2026-03-01', firstEntry: '2026-03-04', periodEnd: '2026-03-31' })).toBe('2026-03-01');
    expect(nextPeriodStart(null, { worksiteStart: null, firstEntry: '2026-03-04', periodEnd: '2026-03-31' })).toBe('2026-03-04');
    expect(nextPeriodStart(null, { worksiteStart: null, firstEntry: null, periodEnd: '2026-03-31' })).toBe('2026-03-31');
  });

  it('ends no statement before the worksite starts — nor before 2000 on a worksite with no start', () => {
    expect(earliestPeriodEnd('2026-03-01')).toBe('2026-03-01');
    expect(earliestPeriodEnd(null)).toBe(PERIOD_FLOOR);
    // A start written before the floor existed does not open earlier days.
    expect(earliestPeriodEnd('0001-01-01')).toBe(PERIOD_FLOOR);
    expect(earliestPeriodEnd('1999-12-31')).toBe(PERIOD_FLOOR);
    expect(PERIOD_FLOOR).toBe('2000-01-01');
  });
});

describe('the statements a caller reads', () => {
  it('shows an outside party what was submitted to it and what was signed, never a draft', () => {
    expect(visibleStatuses(true)).toEqual([MeasurementStatus.SUBMITTED, MeasurementStatus.SIGNED]);
    expect(visibleStatuses(false)).toEqual([MeasurementStatus.DRAFT, MeasurementStatus.SUBMITTED, MeasurementStatus.SIGNED]);
  });
});

describe('a statement as an outside party reads it', () => {
  const statement: IMeasurementStatement = {
    id: 's',
    worksiteId: 'w',
    number: 1,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    status: MeasurementStatus.SUBMITTED,
    version: 3,
    createdByLabel: 'Amel Ben Salah',
    submittedAt: '2026-12-01T08:00:00.000Z',
    signedAt: null,
    signatureMode: null as SignatureMode | null,
    signerName: null,
    signatureReason: null,
    recordedByLabel: null,
    returnReason: 'erreur de saisie du pointeur',
    returnedByLabel: 'Karim Jaziri',
    returnedByEngineer: false,
    lines: [{ contractItemId: 'ci', number: '3.1', label: 'Couche de base', unit: 'm3', proposedQuantity: 300, quantity: 280, note: 'métré' }],
  };

  it('keeps what the statement claims, and none of the company’s inside', () => {
    const seen = forOutsideParty(statement);
    expect(seen).toMatchObject({ returnReason: null, returnedByLabel: null, returnedByEngineer: false });
    expect(seen.lines).toEqual([{ contractItemId: 'ci', number: '3.1', label: 'Couche de base', unit: 'm3', quantity: 280, note: 'métré' }]);
    expect(statement.lines![0]).toHaveProperty('proposedQuantity', 300);
  });

  /** What an outside party may read: listed here by hand, so that a field added to the statement is a decision. */
  const OUTSIDE_KEYS = [
    'createdByLabel', 'id', 'lines', 'number', 'periodEnd', 'periodStart', 'recordedByLabel', 'returnReason', 'returnedByEngineer',
    'returnedByLabel', 'signatureMode', 'signatureReason', 'signedAt', 'signerName', 'status', 'submittedAt', 'version', 'worksiteId',
  ];
  const LINE_KEYS = ['contractItemId', 'label', 'note', 'number', 'quantity', 'unit'];

  it('shows a signature on paper as one, in the signer’s name — never why nor by whom the company recorded it', () => {
    const onPaper: IMeasurementStatement = {
      ...statement,
      status: MeasurementStatus.SIGNED,
      signedAt: '2026-12-05T10:00:00.000Z',
      signatureMode: SignatureMode.OFFLINE,
      signerName: 'Sami Trabelsi',
      signatureReason: 'pas de réseau au bureau de contrôle',
      recordedByLabel: 'Hédi Mansour',
      returnReason: null,
      returnedByLabel: null,
    };
    const seen = forOutsideParty(onPaper);
    expect(Object.keys(seen).sort()).toEqual(OUTSIDE_KEYS);
    expect(Object.keys(seen.lines![0]!).sort()).toEqual(LINE_KEYS);
    expect(seen).toMatchObject({ signatureMode: SignatureMode.OFFLINE, signerName: 'Sami Trabelsi', signatureReason: null, recordedByLabel: null });
    expect(JSON.stringify(seen)).not.toMatch(/réseau|Hédi/);
  });

  it('never lets out a field it does not list, on the statement or on a line', () => {
    const more = { ...statement, internalCost: 123, lines: [{ ...statement.lines![0]!, unitCost: 456 }] } as unknown as IMeasurementStatement;
    const seen = forOutsideParty(more);
    expect(Object.keys(seen).sort()).toEqual(OUTSIDE_KEYS);
    expect(Object.keys(seen.lines![0]!).sort()).toEqual(LINE_KEYS);
    expect(JSON.stringify(seen)).not.toMatch(/123|456/);
  });

  it('keeps the engineer’s own refusal, and a list without lines as it is', () => {
    const refused = { ...statement, returnedByEngineer: true, returnReason: 'à remesurer', returnedByLabel: 'Nadia Gharbi', lines: undefined };
    expect(forOutsideParty(refused)).toEqual(refused);
  });
});
