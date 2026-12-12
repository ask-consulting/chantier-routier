import { describe, expect, it } from 'vitest';
import { PlanNodeLevel, SUBCONTRACT_ERRORS, SUBCONTRACT_LABEL_MAX, SUBCONTRACT_REASON_MAX, type IWorksiteTask } from '@chantia/shared';
import {
  amendmentBody,
  amendmentProblems,
  contractBody,
  contractProblems,
  leafLines,
  planningProgress,
  progressGap,
  readAmount,
  retentionBp,
  statementBody,
  statementProblems,
  storedAmount,
  subcontractErrorKey,
  toCommit,
} from './subcontract-form';
import { formatAmount } from '@/shared/lib/format';
import ar from '../../../../messages/ar.json';
import fr from '../../../../messages/fr.json';

const keys = (problems: { field: string; key: string }[]) => problems.map(({ field, key }) => `${field}:${key}`);

describe('the subcontract forms (docs/35, step 3)', () => {
  it('words every refusal of the API by its own key — never the raw code', () => {
    for (const [key, code] of Object.entries(SUBCONTRACT_ERRORS)) {
      expect(subcontractErrorKey(code)).toBe(key);
    }
    expect(subcontractErrorKey('something.new')).toBe('invalid');
  });

  it('has words for every refusal, in both languages', () => {
    for (const code of Object.values(SUBCONTRACT_ERRORS)) {
      expect(Object.keys(fr.subcontracts.errors)).toContain(subcontractErrorKey(code));
      expect(Object.keys(ar.subcontracts.errors)).toContain(subcontractErrorKey(code));
    }
  });

  it('takes no label or reason that says nothing, as the API does', () => {
    for (const said of ['...', '\u200B', '\u3164']) {
      expect(keys(contractProblems({ supplierId: 's', label: said, amount: '1', retention: '', taskIds: ['t'] }))).toEqual(['label:labelRequired']);
      expect(keys(amendmentProblems({ amount: '1', reason: said }, undefined))).toEqual(['reason:amendmentNeedsReason']);
      expect(keys(statementProblems({ percent: '10', on: '2026-12-10', reason: said }, { percent: 20 }, '2026-12-10'))).toEqual(['reason:percentDownNeedsReason']);
    }
  });

  it('reads an amount in dinars as millimes, from 1 millime to the maximum', () => {
    expect(storedAmount('85000')).toBe(85_000_000);
    expect(storedAmount('0,001')).toBe(1);
    expect(storedAmount('0')).toBeNull();
    expect(storedAmount('')).toBeNull();
    expect(storedAmount('1000000000')).toBe(1_000_000_000_000);
    expect(storedAmount('1000000000,001')).toBeNull();
  });

  it('reads an amount back as the app shows it, copied with its marks', () => {
    expect(storedAmount('10 000')).toBe(10_000_000);
    expect(storedAmount('1 234 567,89')).toBe(1_234_567_890);
    expect(storedAmount('10 000.500')).toBe(10_000_500);
    expect(storedAmount('12500.750')).toBe(12_500_750);
    for (const locale of ['fr', 'ar'] as const) {
      expect(storedAmount(formatAmount(10_000_500, locale).replace(/\u00a0.*$/, ''))).toBe(10_000_500);
    }
  });

  it.each([
    ['10.000', 'amountUnclear'],
    ['850.500', 'amountUnclear'],
    ['10 00', 'amountUnread'],
    ['1 0000', 'amountUnread'],
    ['1.234,5', 'amountUnread'],
    ['dix', 'amountUnread'],
    ['0', 'amountRange'],
    ['1000000001', 'amountRange'],
  ])('never guesses « %s »: %s', (said, key) => {
    expect(readAmount(said)).toEqual({ key });
    expect(storedAmount(said)).toBeNull();
    expect(keys(amendmentProblems({ amount: said, reason: 'Plus' }, undefined))).toEqual([`amount:${key}`]);
  });

  it('reads a retention in percent as basis points — empty is none, never a rate proposed', () => {
    expect(retentionBp('')).toBe(0);
    expect(retentionBp('5')).toBe(500);
    expect(retentionBp('2,5')).toBe(250);
    expect(retentionBp('2.25')).toBe(225);
    expect(retentionBp('2.255')).toBeNull();
    expect(retentionBp('100')).toBe(10_000);
    expect(retentionBp('100.01')).toBeNull();
    expect(retentionBp('cinq')).toBeNull();
  });

  it('says each missing piece of a contract under its field, and sends it trimmed', () => {
    expect(keys(contractProblems({ supplierId: '', label: '  ', amount: '', retention: 'x', taskIds: [] }))).toEqual([
      'supplierId:supplierRequired',
      'label:labelRequired',
      'amount:amountRange',
      'retention:retentionRange',
      'taskIds:tasksRequired',
    ]);
    expect(keys(contractProblems({ supplierId: 's', label: 'a'.repeat(SUBCONTRACT_LABEL_MAX + 1), amount: '1', retention: '', taskIds: ['t'] }))).toEqual(['label:tooLong']);
    const draft = { supplierId: 's-1', label: ' Bordures ', amount: '85000,5', retention: '5', taskIds: ['t-1', 't-2'] };
    expect(contractProblems(draft)).toEqual([]);
    expect(contractBody(draft, 'r-1')).toEqual({ requestId: 'r-1', supplierId: 's-1', label: 'Bordures', amount: 85_000_500, retentionRateBp: 500, taskIds: ['t-1', 't-2'] });
  });

  it('asks a reason for a percent lower than the last statement — never for the same or a higher one', () => {
    const today = '2026-12-11';
    const last = { percent: 60 };
    expect(keys(statementProblems({ percent: '40', on: today, reason: '' }, last, today))).toEqual(['reason:percentDownNeedsReason']);
    expect(statementProblems({ percent: '40', on: today, reason: 'Erreur de mesure' }, last, today)).toEqual([]);
    expect(statementProblems({ percent: '60', on: today, reason: '' }, last, today)).toEqual([]);
    expect(statementProblems({ percent: '0', on: today, reason: '' }, null, today)).toEqual([]);
    expect(keys(statementProblems({ percent: '101', on: '', reason: '' }, null, today))).toEqual(['percent:percentRange', 'on:onRequired']);
    expect(keys(statementProblems({ percent: '50.5', on: '2026-12-12', reason: '' }, null, today))).toEqual(['percent:percentRange', 'on:onInFuture']);
    expect(keys(statementProblems({ percent: '70', on: today, reason: 'a'.repeat(SUBCONTRACT_REASON_MAX + 1) }, last, today))).toEqual(['reason:tooLong']);
    expect(statementBody({ percent: '070', on: today, reason: '  ' }, null, 'r-2')).toEqual({ requestId: 'r-2', basedOn: null, percent: 70, on: today, reason: null });
    expect(statementBody({ percent: '40', on: today, reason: ' Reprise ' }, 'st-1', 'r-3')).toMatchObject({ basedOn: 'st-1', reason: 'Reprise' });
  });

  it('refuses an amendment below what is certified, or without its reason', () => {
    expect(keys(amendmentProblems({ amount: '40', reason: '' }, 50_000))).toEqual(['amount:amountBelowCertified', 'reason:amendmentNeedsReason']);
    expect(amendmentProblems({ amount: '50', reason: 'Plus-value' }, 50_000)).toEqual([]);
    expect(amendmentProblems({ amount: '40', reason: 'Moins-value' }, undefined)).toEqual([]);
    expect(keys(amendmentProblems({ amount: '0', reason: 'x' }, 0))).toEqual(['amount:amountRange']);
    expect(amendmentBody({ amount: '90000', reason: ' Avenant 1 ' }, 4)).toEqual({ version: 4, amount: 90_000_000, amendmentReason: 'Avenant 1' });
  });

  it('offers only the lowest lines, named by their path, and compares the planning with what is stated', () => {
    const task = (id: string, label: string, progress: number, children: IWorksiteTask[] = []) =>
      ({ id, label, progress, children, level: PlanNodeLevel.TASK }) as unknown as IWorksiteTask;
    const plan = [task('p', 'Chaussée', 50, [task('a', 'Bordures', 80), task('b', 'Trottoirs', 30)]), task('c', 'Signalisation', 0)];
    expect(leafLines(plan)).toEqual([
      { id: 'a', label: 'Chaussée › Bordures', progress: 80 },
      { id: 'b', label: 'Chaussée › Trottoirs', progress: 30 },
      { id: 'c', label: 'Signalisation', progress: 0 },
    ]);
    const leaves = leafLines(plan);
    expect(planningProgress(['a', 'b'], leaves)).toBe(55);
    expect(planningProgress(['a', 'gone'], leaves)).toBe(80);
    expect(planningProgress(['gone'], leaves)).toBeNull();
    expect(progressGap(75, 55)).toBe(false);
    expect(progressGap(76, 55)).toBe(true);
    expect(progressGap(34, 55)).toBe(true);
    expect(progressGap(90, null)).toBe(false);
  });

  it('says what is still to come only when the money was sent', () => {
    expect(toCommit({ amount: 100_000, certified: 30_000 })).toBe(70_000);
    expect(toCommit({ amount: undefined, certified: undefined })).toBeUndefined();
  });
});
