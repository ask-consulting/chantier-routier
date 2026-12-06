import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, ExpensePaidFrom, ExpenseType } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { forgetPhotosExcept, keepPhoto } from '@/shared/offline/photo-store';
import { files } from '@/test/file-system';
import { bodyOf, isQueuedExpense, nextDue, outcomeOf, splitByAge, waiting, type QueuedExpense } from './queue';
import { acknowledgeDropped, keepQueue, readQueue } from './storage';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 6, 9);
const entry = (more: Partial<QueuedExpense> = {}): QueuedExpense => ({
  key: 'k-1',
  worksiteId: 'rn7',
  worksiteName: 'RN7 nord',
  type: ExpenseType.FUEL,
  amount: 12_500,
  spentOn: '2026-12-06',
  label: null,
  supplier: null,
  paidFrom: ExpensePaidFrom.COMPANY,
  withPhoto: false,
  queuedAt: NOW,
  attempts: 0,
  nextTryAt: NOW,
  ...more,
});

beforeEach(async () => {
  files.clear();
  await AsyncStorage.clear();
});

describe('a queued expense', () => {
  it('is read back only as this app writes it — never a float amount, an unknown kind, a path or a free text', () => {
    expect(isQueuedExpense(entry())).toBe(true);
    expect(isQueuedExpense(entry({ refused: 'expense.errors.notYours', fileId: 'f-1', restarted: true }))).toBe(true);
    expect(isQueuedExpense({ ...entry(), restarted: 'yes' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), amount: 12.5 })).toBe(false);
    expect(isQueuedExpense({ ...entry(), type: 'bribe' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), key: '../x' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), fileId: '../x' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), refused: 'Texte libre' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), spentOn: 'hier' })).toBe(false);
    expect(isQueuedExpense(null)).toBe(false);
  });

  it('is sent under its key, as entered, and the refused ones wait for the person', () => {
    expect(bodyOf(entry(), 'f-1')).toEqual({ clientId: 'k-1', type: 'fuel', amount: 12_500, spentOn: '2026-12-06', label: null, supplier: null, paidFrom: 'company', receiptFileId: 'f-1' });
    const queue = [entry({ key: 'a', refused: 'expense.errors.notYours' }), entry({ key: 'b', nextTryAt: NOW + 1 }), entry({ key: 'c' })];
    expect(nextDue(queue, NOW)?.key).toBe('c');
    expect(waiting(queue).map((one) => one.key)).toEqual(['b', 'c']);
    expect(splitByAge([entry({ queuedAt: NOW - 8 * DAY }), entry()], NOW).dropped).toHaveLength(1);
  });

  it('is retried on no answer, a server error or too many; kept for the account on a 401; refused otherwise, in its own words', () => {
    expect(outcomeOf(new NetworkError(false))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(503, 'x'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(429, 'x'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(401, 'x'))).toEqual({ kind: 'session' });
    expect(outcomeOf(new ApiError(403, 'x'))).toEqual({ kind: 'refused', reason: 'expense.errors.notYours' });
  });
});

describe('the queue on the phone', () => {
  it('gives up what waited past seven days, its receipt with it, counted until read', async () => {
    files.set('file:///old.jpg', { modificationTime: NOW });
    files.set('file:///new.jpg', { modificationTime: NOW });
    await keepPhoto('u1', 'old-1', 'file:///old.jpg', 'expenses');
    await keepPhoto('u1', 'new-1', 'file:///new.jpg', 'expenses');
    await keepQueue('u1', [entry({ key: 'old-1', withPhoto: true, queuedAt: NOW - 8 * DAY }), entry({ key: 'new-1', withPhoto: true })], NOW);

    const read = await readQueue('u1', NOW);
    expect(read.queue.map((one) => one.key)).toEqual(['new-1']);
    expect(read.dropped).toBe(1);
    expect([...files.keys()]).toEqual(['file:///caches/chantia-photos/u1/expenses-new-1.jpg']);
    expect((await readQueue('u1', NOW)).dropped).toBe(1);

    await acknowledgeDropped('u1');
    expect((await readQueue('u1', NOW)).dropped).toBe(0);
  });

  it('keeps each queue’s photos to itself: tidying the receptions leaves the receipts, and the other way round', async () => {
    files.set('file:///r.jpg', { modificationTime: NOW });
    files.set('file:///e.jpg', { modificationTime: NOW });
    await keepPhoto('u1', 'reception-1', 'file:///r.jpg');
    await keepPhoto('u1', 'expense-1', 'file:///e.jpg', 'expenses');
    expect(forgetPhotosExcept('u1', new Set(['reception-1']), 'expenses')).toEqual(['expense-1']);
    expect([...files.keys()]).toEqual(['file:///caches/chantia-photos/u1/reception-1.jpg']);

    files.set('file:///e.jpg', { modificationTime: NOW });
    await keepPhoto('u1', 'expense-1', 'file:///e.jpg', 'expenses');
    expect(forgetPhotosExcept('u1', new Set(['reception-1']))).toEqual([]);
    expect(files.size).toBe(2);
  });
});
