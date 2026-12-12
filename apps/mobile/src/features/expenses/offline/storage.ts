import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { givenUpList } from '@/shared/offline/given-up';
import { forgetPhoto, forgetPhotosExcept } from '@/shared/offline/photo-store';
import { tellApart, type IExpenseEquipment, type IExpenseWorker } from '@chantia/shared';
import { isQueuedExpense, KEY, splitByAge, type QueuedExpense } from './queue';

const QUEUE = 'expenses.queue';
/** The keys of the expenses given up, until the person has read so: one never counted twice. */
const dropped = givenUpList('expenses.dropped', KEY);
/** A refused one was already said on its row: only what never got its answer is lost unknowingly. */
const unanswered = (expenses: readonly QueuedExpense[]) => expenses.filter((expense) => expense.refused === undefined).map((expense) => expense.key);

// The whole queue gone for age — the app not opened for a week: counted as given up, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? unanswered(value.filter(isQueuedExpense)) : []);
});

/**
 * The account's expenses waiting on the phone. Past seven days they go, their
 * receipts with them, and are counted so the person is told; a receipt no
 * expense waits for goes too.
 */
export async function readQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedExpense[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedExpense) : [];
  const { fresh, dropped: old } = splitByAge(valid, now);
  for (const expense of old) {
    forgetPhoto(accountId, expense.key, 'expenses');
  }
  forgetPhotosExcept(accountId, new Set(fresh.filter((expense) => expense.withPhoto).map((expense) => expense.key)), 'expenses');
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, unanswered(old)) };
}

export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);
export const keepQueue = (accountId: string, queue: readonly QueuedExpense[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);

const workersName = (worksiteId: string) => `${SHELVES.expenseWorkers}${worksiteId}`;

/** A worker as the picker keeps it: an id, a name and what tells them from another of the same name, nothing more. */
export function isKeptWorker(value: unknown): value is IExpenseWorker {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const worker = value as Record<string, unknown>;
  const { qualification, alike } = worker;
  return (
    Object.keys(worker).filter((field) => field !== 'qualification' && field !== 'alike').sort().join(',') === 'id,name' &&
    (qualification === undefined || (typeof qualification === 'string' && qualification.length > 0 && qualification.length <= 100)) &&
    (alike === undefined || alike === true) &&
    typeof worker.id === 'string' &&
    KEY.test(worker.id) &&
    typeof worker.name === 'string' &&
    worker.name.length > 0 &&
    worker.name.length <= 200
  );
}

/** The worksite's team, for an advance entered without network: per account, seven days at most. */
export const keepWorkers = (accountId: string, worksiteId: string, workers: readonly IExpenseWorker[]) => keep(accountId, workersName(worksiteId), workers);

/** A list kept before the API told two of the same name apart says nothing of them: said alike here. One kept since is left as it was. */
const withAlike = (workers: IExpenseWorker[]): IExpenseWorker[] => {
  const apart = tellApart(workers);
  return workers.map(({ id, name }, index) => ({ id, name, ...apart[index] }));
};

export async function readWorkers(accountId: string, worksiteId: string): Promise<{ value: IExpenseWorker[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, workersName(worksiteId));
  return stored && Array.isArray(stored.value) && stored.value.every(isKeptWorker) ? { value: withAlike(stored.value), savedAt: stored.savedAt } : null;
}

const machinesName = (worksiteId: string, on: string) => `${SHELVES.expenseMachines}${worksiteId}.${on}`;

/** A machine as the picker keeps it: an id and its two names, nothing more. */
export function isKeptMachine(value: unknown): value is IExpenseEquipment {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const machine = value as Record<string, unknown>;
  const name = (one: unknown) => typeof one === 'string' && one.length > 0 && one.length <= 200;
  return (
    Object.keys(machine).sort().join(',') === 'designation,fleetNumber,id' &&
    typeof machine.id === 'string' &&
    KEY.test(machine.id) &&
    name(machine.designation) &&
    (machine.fleetNumber === null || name(machine.fleetNumber))
  );
}

/** The worksite's machines of one day, for an expense entered without network: never another day's, they move. */
export const keepMachines = (accountId: string, worksiteId: string, on: string, machines: readonly IExpenseEquipment[]) => keep(accountId, machinesName(worksiteId, on), machines);

export async function readMachines(accountId: string, worksiteId: string, on: string): Promise<{ value: IExpenseEquipment[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, machinesName(worksiteId, on));
  return stored && Array.isArray(stored.value) && stored.value.every(isKeptMachine) ? { value: stored.value, savedAt: stored.savedAt } : null;
}
