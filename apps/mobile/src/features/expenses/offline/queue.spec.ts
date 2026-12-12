import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, ExpensePaidFrom, ExpenseType } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { forgetPhotosExcept, keepPhoto } from '@/shared/offline/photo-store';
import { files } from '@/test/file-system';
import { bodyOf, isQueuedExpense, LOCAL_ERROR_TRIES, nextDue, outcomeOf, splitByAge, waiting, type QueuedExpense } from './queue';
import { acknowledgeDropped, isKeptMachine, isKeptWorker, keepMachines, keepQueue, keepWorkers, readMachines, readQueue, readWorkers } from './storage';

const DAY = 86_400_000;
/** A key as the phone makes them: a UUID. */
const K = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.UTC(2026, 11, 6, 9);
const entry = (more: Partial<QueuedExpense> = {}): QueuedExpense => ({
  key: K(1),
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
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

describe('an advance and its worker (docs/21 §3)', () => {
  const advance = (more: Partial<QueuedExpense> = {}) => entry({ type: ExpenseType.ADVANCE, workerId: K(7), ...more });

  it('is read back with its worker — a UUID, on an advance only', () => {
    expect(isQueuedExpense(advance())).toBe(true);
    // An advance from before: none named.
    expect(isQueuedExpense(advance({ workerId: undefined }))).toBe(true);
    expect(isQueuedExpense(entry({ workerId: K(7) }))).toBe(false);
    expect(isQueuedExpense(advance({ workerId: 'Zied' }))).toBe(false);
    expect(isQueuedExpense({ ...advance(), workerId: 7 })).toBe(false);
  });

  it('sends its worker as kept, and nothing of one when none was kept — the body its key names, unchanged', () => {
    expect(bodyOf(advance(), null)).toMatchObject({ type: 'advance', workerId: K(7) });
    expect(bodyOf(entry(), null)).not.toHaveProperty('workerId');
    expect(bodyOf(advance(), null)).toEqual(bodyOf(advance(), null));
  });

  it('takes a worker refused (400 on workerId) for a refusal on its row, never sent again', () => {
    const refused = new ApiError(400, 'x', [{ field: 'workerId', code: 'expenses.errors.invalid', message: 'x' }]);
    expect(outcomeOf(refused, 0)).toEqual({ kind: 'refused', reason: 'expense.errors.workerId' });
    const required = new ApiError(400, 'x', [{ field: 'workerId', code: 'expenses.errors.workerRequired', message: 'x' }]);
    // None named: said as such, not as « this worker ».
    expect(outcomeOf(required, 0)).toEqual({ kind: 'refused', reason: 'expense.errors.workerRequired' });
    expect(isQueuedExpense(advance({ refused: 'expense.errors.workerId' }))).toBe(true);
  });

  it('keeps the team per account and worksite, names only — anything more is not read back', async () => {
    await keepWorkers('u1', '00000000-0000-4000-8000-0000000007a7', [{ id: K(7), name: 'Zied Hammami' }]);
    expect((await readWorkers('u1', '00000000-0000-4000-8000-0000000007a7'))?.value).toEqual([{ id: K(7), name: 'Zied Hammami' }]);
    expect(await readWorkers('u1', 'villa')).toBeNull();
    expect(await readWorkers('u2', '00000000-0000-4000-8000-0000000007a7')).toBeNull();
    expect(isKeptWorker({ id: K(7), name: 'Zied', rate: 35_000 })).toBe(false);
    expect(isKeptWorker({ id: 'w7', name: 'Zied' })).toBe(false);
    expect(isKeptWorker({ id: K(7), name: '' })).toBe(false);
  });

  it('keeps what tells two workers of the same name apart, as the API says it and no longer', async () => {
    const team = [{ id: K(7), name: 'Ali', qualification: 'Maçon' }, { id: K(8), name: 'Ali', alike: true as const }, { id: K(9), name: 'Zied' }];
    await keepWorkers('u1', '00000000-0000-4000-8000-0000000007a7', team);
    expect((await readWorkers('u1', '00000000-0000-4000-8000-0000000007a7'))?.value).toEqual(team);
    // A list an older version of the app kept: two of the same name, and nothing said of them.
    await keepWorkers('u1', '00000000-0000-4000-8000-0000000007a7', [{ id: K(7), name: 'Ali' }, { id: K(8), name: 'ali ' }, { id: K(9), name: 'Zied' }]);
    expect((await readWorkers('u1', '00000000-0000-4000-8000-0000000007a7'))?.value).toEqual([{ id: K(7), name: 'Ali', alike: true }, { id: K(8), name: 'ali ', alike: true }, { id: K(9), name: 'Zied' }]);
    const one = { id: K(7), name: 'Ali' };
    expect(isKeptWorker({ ...one, qualification: 'x'.repeat(100), alike: true })).toBe(true);
    for (const more of [{ qualification: 'x'.repeat(101) }, { qualification: '' }, { qualification: 7 }, { qualification: null }, { alike: false }, { alike: 'true' }]) {
      expect(isKeptWorker({ ...one, ...more })).toBe(false);
    }
  });
});

describe('a fuel or repair expense and its machine (docs/30 §12.4)', () => {
  const SITE = '00000000-0000-4000-8000-0000000007a7';
  const GRADER = { id: K(9), designation: 'Niveleuse', fleetNumber: 'NIV-2' };

  it('is read back with its machine — a UUID, on those two kinds only — and sent as kept', () => {
    expect(isQueuedExpense(entry({ equipmentId: K(9) }))).toBe(true);
    expect(isQueuedExpense(entry({ type: ExpenseType.REPAIR, equipmentId: K(9) }))).toBe(true);
    expect(isQueuedExpense(entry({ type: ExpenseType.RENTAL, equipmentId: K(9) }))).toBe(false);
    expect(isQueuedExpense(entry({ equipmentId: 'NIV-2' }))).toBe(false);
    expect(bodyOf(entry({ equipmentId: K(9) }), null)).toMatchObject({ type: 'fuel', equipmentId: K(9) });
    expect(bodyOf(entry(), null)).not.toHaveProperty('equipmentId');
  });

  it('takes a machine refused for a refusal on its row', () => {
    const refused = new ApiError(400, 'x', [{ field: 'equipmentId', code: 'expenses.errors.invalid', message: 'x' }]);
    expect(outcomeOf(refused, 0)).toEqual({ kind: 'refused', reason: 'expense.errors.equipmentId' });
    expect(isQueuedExpense(entry({ equipmentId: K(9), refused: 'expense.errors.equipmentId' }))).toBe(true);
  });

  it('keeps the machines per account, worksite and day, names only — another day’s are never read for this one', async () => {
    await keepMachines('u1', SITE, '2026-12-06', [GRADER, { ...GRADER, id: K(8), fleetNumber: null }]);
    expect((await readMachines('u1', SITE, '2026-12-06'))?.value).toHaveLength(2);
    expect(await readMachines('u1', SITE, '2026-12-05')).toBeNull();
    expect(await readMachines('u2', SITE, '2026-12-06')).toBeNull();
    expect(isKeptMachine({ ...GRADER, dailyRate: 450_000 })).toBe(false);
    expect(isKeptMachine({ ...GRADER, id: 'm9' })).toBe(false);
    expect(isKeptMachine({ ...GRADER, designation: '' })).toBe(false);
  });
});

describe('a « Sous-traitance » expense and its contract (docs/35 §5)', () => {
  const paid = (over = {}) => entry({ type: ExpenseType.SUBCONTRACTING, ...over });

  it('is read back with its contract — a UUID, on that kind only, nothing else of it — and sent as kept', () => {
    expect(isQueuedExpense(paid({ subcontractId: K(9) }))).toBe(true);
    expect(isQueuedExpense(entry({ subcontractId: K(9) }))).toBe(false);
    expect(isQueuedExpense(paid({ subcontractId: 'Peinture' }))).toBe(false);
    expect(isQueuedExpense({ ...paid({ subcontractId: K(9) }), contractLabel: 'Peinture' })).toBe(false);
    expect(bodyOf(paid({ subcontractId: K(9) }), null)).toMatchObject({ type: 'subcontracting', subcontractId: K(9) });
    expect(bodyOf(paid(), null)).not.toHaveProperty('subcontractId');
  });

  it('not found: the contract or the worksite when it named one, else the worksite alone; 403 is the right to record', () => {
    expect(outcomeOf(new ApiError(404, 'x'), 0, true)).toEqual({ kind: 'refused', reason: 'expense.errors.subcontractId' });
    expect(outcomeOf(new ApiError(404, 'x'), 0)).toEqual({ kind: 'refused', reason: 'expense.errors.notYours' });
    expect(outcomeOf(new ApiError(403, 'x'), 0, true)).toEqual({ kind: 'refused', reason: 'expense.errors.notYours' });
    expect(isQueuedExpense(paid({ subcontractId: K(9), refused: 'expense.errors.subcontractId' }))).toBe(true);
  });
});
