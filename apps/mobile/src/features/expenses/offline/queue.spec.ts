import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, ExpensePaidFrom, ExpenseType } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { forgetPhotosExcept, keepPhoto } from '@/shared/offline/photo-store';
import { files } from '@/test/file-system';
import { bodyOf, isQueuedExpense, LOCAL_ERROR_TRIES, nextDue, outcomeOf, splitByAge, waiting, type QueuedExpense } from './queue';
import { acknowledgeDropped, keepQueue, readQueue } from './storage';

const DAY = 86_400_000;
/** A key as the phone makes them: a UUID. */
const K = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.UTC(2026, 11, 6, 9);
const entry = (more: Partial<QueuedExpense> = {}): QueuedExpense => ({
  key: K(1),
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
    expect(isQueuedExpense(entry({ refused: 'expense.errors.notYours', fileId: 'f-1' }))).toBe(true);
    expect(isQueuedExpense({ ...entry(), amount: 12.5 })).toBe(false);
    expect(isQueuedExpense({ ...entry(), type: 'bribe' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), key: '../x' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), fileId: '../x' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), refused: 'Texte libre' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), spentOn: 'hier' })).toBe(false);
    // Its key is the phone's UUID; a word made of spaces is no word; nothing more than what the app writes.
    expect(isQueuedExpense({ ...entry(), key: 'k-1' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), label: '   ' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), supplier: ' ' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), note: 'x' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), refused: 'expense.errors.madeUp' })).toBe(false);
    expect(isQueuedExpense({ ...entry(), photoLost: false })).toBe(false);
    expect(isQueuedExpense({ ...entry(), resent: -1 })).toBe(false);
    expect(isQueuedExpense(entry({ resent: 2 }))).toBe(true);
    expect(isQueuedExpense(entry({ photoLost: true, withPhoto: true }))).toBe(true);
    expect(isQueuedExpense(null)).toBe(false);
  });

  it('is sent under its key, as entered, and the refused ones wait for the person', () => {
    expect(bodyOf(entry(), 'f-1')).toEqual({ clientId: K(1), type: 'fuel', amount: 12_500, spentOn: '2026-12-06', label: null, supplier: null, paidFrom: 'company', receiptFileId: 'f-1' });
    const queue = [entry({ key: K(1), refused: 'expense.errors.notYours' }), entry({ key: K(2), attempts: 1, nextTryAt: NOW + 1 }), entry({ key: K(3), photoLost: true }), entry({ key: K(4) })];
    // A lost photo holds its expense: never sent without it unless the person says so.
    expect(nextDue(queue, NOW)?.key).toBe(K(4));
    expect(waiting(queue).map((one) => one.key)).toEqual([K(2), K(3), K(4)]);
    expect(splitByAge([entry({ queuedAt: NOW - 8 * DAY }), entry()], NOW).dropped).toHaveLength(1);
  });

  it('is retried on no answer, a server error or too many; kept for the account on a 401; refused otherwise, in its own words', () => {
    expect(outcomeOf(new NetworkError(false), 50)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(503, 'x'), 50)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(429, 'x'), 0)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(401, 'x'), 0)).toEqual({ kind: 'session' });
    expect(outcomeOf(new ApiError(403, 'x'), 0)).toEqual({ kind: 'refused', reason: 'expense.errors.notYours' });
    // Its receipt's file refused (purged while the phone was late): sent again from the phone.
    expect(outcomeOf(new ApiError(400, 'x', [{ field: 'receiptFileId', code: 'form.errors.invalid', message: 'x' }]), 0)).toEqual({ kind: 'resendReceipt' });
    // A receipt taken is another expense's file: answered after the key, nothing recorded under it.
    expect(outcomeOf(new ApiError(409, 'x', [{ field: 'receiptFileId', code: 'expenses.errors.receiptTaken', message: 'x' }]), 0)).toEqual({ kind: 'resendReceipt' });
  });

  it('tries an error of the app itself a few times, then says it: never retried without end', () => {
    expect(outcomeOf(new TypeError('x'), 0)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new TypeError('x'), LOCAL_ERROR_TRIES - 2)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new TypeError('x'), LOCAL_ERROR_TRIES - 1)).toEqual({ kind: 'refused', reason: 'expense.errors.app' });
  });
});

describe('the queue on the phone', () => {
  it('gives up what waited past seven days, its receipt with it, counted until read', async () => {
    files.set('file:///old.jpg', { modificationTime: NOW });
    files.set('file:///new.jpg', { modificationTime: NOW });
    await keepPhoto('u1', K(8), 'file:///old.jpg', 'expenses');
    await keepPhoto('u1', K(9), 'file:///new.jpg', 'expenses');
    await keepQueue('u1', [entry({ key: K(8), withPhoto: true, queuedAt: NOW - 8 * DAY }), entry({ key: K(9), withPhoto: true })], NOW);

    const read = await readQueue('u1', NOW);
    expect(read.queue.map((one) => one.key)).toEqual([K(9)]);
    expect(read.dropped).toBe(1);
    expect([...files.keys()]).toEqual([`file:///caches/chantia-photos/u1/expenses-${K(9)}.jpg`]);
    expect((await readQueue('u1', NOW)).dropped).toBe(1);
    // The same expense given up again (read back from an older copy): still one. A refused one was said on its row: not counted.
    await keepQueue('u1', [entry({ key: K(8), queuedAt: NOW - 9 * DAY }), entry({ key: K(7), queuedAt: NOW - 9 * DAY, refused: 'expense.errors.notYours' })], NOW);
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
