import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { ExpensePaidFrom, ExpenseType, IAccessGrant, ICreateExpense, IExpense, IExpenseEquipment, Permission, SUBCONTRACT_ERRORS } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import { FileStore } from '@src/app/files/domain/file.ports';
import { AccountDirectory } from '@shared/accounts/account-directory.port';
import {
  CancelExpenseHandler,
  GetExpenseEquipmentHandler,
  GetExpenseReceiptHandler,
  GetMyExpensesHandler,
  RecordExpenseHandler,
} from './application/expense.handlers';
import {
  CancelExpenseCommand,
  GetExpenseEquipmentQuery,
  GetExpenseReceiptQuery,
  GetMyExpensesQuery,
  RecordExpenseCommand,
} from './application/expense.messages';
import { askedExpense, NewExpense, sameExpense } from './domain/expense';
import {
  ExpenseAlreadyCancelledException,
  ExpenseClientIdTakenException,
  InvalidExpenseException,
} from './domain/expense.exceptions';
import { ExpenseFacts, ExpensePort } from './domain/expense.port';
import { ExpenseController } from './presentation/expense.controller';

const FUEL: ICreateExpense = {
  type: ExpenseType.FUEL,
  amount: 350_500,
  spentOn: '2026-12-05',
  paidFrom: ExpensePaidFrom.WORKSITE_CASH,
  label: '  Gasoil niveleuse ',
};
const ADVANCE: ICreateExpense = { type: ExpenseType.ADVANCE, amount: 50_000, spentOn: '2026-12-05', paidFrom: ExpensePaidFrom.WORKSITE_CASH, workerId: 'w-1' };
const NOW = new Date('2026-12-06T10:00:00Z');
const make = (data: Partial<ICreateExpense>) =>
  NewExpense.create({ id: 'e-1', organizationId: 'org-1', worksiteId: 'ws-1', recordedBy: { id: 'u-1', label: 'Ali Ben Salah' }, data: { ...FUEL, ...data }, now: NOW });

describe('an expense, as entered', () => {
  it('takes an amount above zero, in whole millimes', () => {
    expect(make({}).amount).toBe(350_500);
    for (const amount of [0, -5, 12.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      expect(() => make({ amount })).toThrow(InvalidExpenseException);
    }
  });

  it('takes a real day, tomorrow at most on Tunis time', () => {
    expect(make({ spentOn: '2026-12-07' }).spentOn).toBe('2026-12-07');
    for (const spentOn of ['2026-12-08', '2026-02-31', '06/12/2026', '']) {
      expect(() => make({ spentOn })).toThrow(InvalidExpenseException);
    }
  });

  it('knows its kinds and sources of money, nothing else', () => {
    expect(() => make({ type: 'bribe' as ExpenseType })).toThrow(InvalidExpenseException);
    expect(() => make({ paidFrom: 'friend' as ExpensePaidFrom })).toThrow(InvalidExpenseException);
  });

  it('trims its texts, and keeps none for blank', () => {
    const expense = make({ supplier: '   ' });
    expect(expense.label).toBe('Gasoil niveleuse');
    expect(expense.supplier).toBeNull();
  });

  it('tells the same entry sent again from another under the same key', () => {
    const recorded = askedExpense('ws-1', FUEL);
    expect(sameExpense(recorded, askedExpense('ws-1', { ...FUEL, label: 'Gasoil niveleuse' }))).toBe(true);
    expect(sameExpense(recorded, askedExpense('ws-1', { ...FUEL, amount: 350_000 }))).toBe(false);
    expect(sameExpense(recorded, askedExpense('ws-2', FUEL))).toBe(false);
    expect(sameExpense(recorded, askedExpense('ws-1', { ...FUEL, receiptFileId: 'f-1' }))).toBe(false);
    expect(sameExpense(recorded, askedExpense('ws-1', { ...FUEL, paidFrom: ExpensePaidFrom.OWN_POCKET }))).toBe(false);
    // The worker an advance goes to is part of what was asked: another one, another request.
    const advance = askedExpense('ws-1', ADVANCE);
    expect(sameExpense(advance, askedExpense('ws-1', { ...ADVANCE }))).toBe(true);
    expect(sameExpense(advance, askedExpense('ws-1', { ...ADVANCE, workerId: 'w-2' }))).toBe(false);
    expect(sameExpense(advance, askedExpense('ws-1', { ...ADVANCE, workerId: null }))).toBe(false);
  });

  it('names a machine on fuel or a repair only, and takes it into its key', () => {
    expect(make({ equipmentId: 'm-1' }).equipmentId).toBe('m-1');
    expect(make({ type: ExpenseType.REPAIR, equipmentId: 'm-1' }).equipmentId).toBe('m-1');
    expect(make({}).equipmentId).toBeNull();
    for (const type of Object.values(ExpenseType).filter((one) => one !== ExpenseType.FUEL && one !== ExpenseType.REPAIR)) {
      expect(() => make({ type, equipmentId: 'm-1' })).toThrow(InvalidExpenseException);
    }
    const asked = askedExpense('ws-1', { ...FUEL, equipmentId: 'm-1' });
    expect(sameExpense(asked, askedExpense('ws-1', { ...FUEL, equipmentId: 'm-1' }))).toBe(true);
    expect(sameExpense(asked, askedExpense('ws-1', { ...FUEL, equipmentId: 'm-2' }))).toBe(false);
    expect(sameExpense(asked, askedExpense('ws-1', FUEL))).toBe(false);
  });

  it('names a worker on an advance only', () => {
    expect(make(ADVANCE).workerId).toBe('w-1');
    expect(make({ ...ADVANCE, workerId: undefined }).workerId).toBeNull();
    expect(() => make({ workerId: 'w-1' })).toThrow(InvalidExpenseException);
  });
});

const EXPENSE = { id: 'e-1', worksiteId: 'ws-1' } as IExpense;
const MACHINE: IExpenseEquipment = { id: 'm-1', designation: 'Niveleuse', fleetNumber: 'NIV-2' };

function port(over: Partial<ExpensePort> = {}): ExpensePort & Record<keyof ExpensePort, ReturnType<typeof vi.fn>> {
  return {
    record: vi.fn(async () => EXPENSE),
    findByClientId: vi.fn(async () => null),
    factsOf: vi.fn(async () => null),
    taskOnWorksite: vi.fn(async () => true),
    workerOnWorksite: vi.fn(async () => true),
    subcontractOnWorksite: vi.fn(async () => true),
    machinesOn: vi.fn(async () => [MACHINE]),
    teamOf: vi.fn(async () => []),
    listForWorksite: vi.fn(async () => []),
    findMine: vi.fn(async () => []),
    cancel: vi.fn(async () => EXPENSE),
    ...over,
  } as never;
}

/** Every account named after itself: `u-2` is « Prénom u-2 ». */
const accounts = {
  activeNames: vi.fn(async (ids: string[]) => ids.map((id) => ({ id, firstName: 'Prénom', lastName: id }))),
} as unknown as AccountDirectory;

const store = (file: { contentType: string } | null, link: { url: string; expiresAt: string } | null = null) =>
  ({
    findForWorksite: vi.fn(async (..._args: unknown[]) => file),
    signedLink: vi.fn(async (..._args: unknown[]) => link),
  }) as unknown as FileStore & { findForWorksite: ReturnType<typeof vi.fn>; signedLink: ReturnType<typeof vi.fn> };

describe('RecordExpenseHandler', () => {
  const record = (expenses: ExpensePort, data: ICreateExpense = FUEL, files = store({ contentType: 'image/jpeg' })) =>
    new RecordExpenseHandler(expenses, files, accounts).execute(new RecordExpenseCommand('org-1', 'ws-1', 'u-1', data));

  it('takes a contract of this worksite on a subcontracting payment only, read under purchase:read — 404 otherwise, as unknown', async () => {
    const PAYMENT = { ...FUEL, type: ExpenseType.SUBCONTRACTING, subcontractId: 'sc-1' };
    const reads = (expenses: ExpensePort, data: ICreateExpense, readsContracts: boolean) =>
      new RecordExpenseHandler(expenses, store(null), accounts).execute(new RecordExpenseCommand('org-1', 'ws-1', 'u-1', data, readsContracts));
    const kept = port();
    await reads(kept, PAYMENT, true);
    expect(kept.subcontractOnWorksite).toHaveBeenCalledWith('sc-1', 'ws-1');
    expect(kept.record).toHaveBeenCalledWith(expect.objectContaining({ subcontractId: 'sc-1' }));
    for (const [expenses, readsContracts] of [[port({ subcontractOnWorksite: vi.fn(async () => false) }), true], [port(), false]] as const) {
      await expect(reads(expenses, PAYMENT, readsContracts)).rejects.toBeInstanceOf(ResourceNotFoundException);
      expect(expenses.record).not.toHaveBeenCalled();
    }
    const mismatch = port();
    await expect(reads(mismatch, { ...PAYMENT, type: ExpenseType.MATERIALS }, true)).rejects.toMatchObject({ fieldErrors: [{ field: 'subcontractId', code: SUBCONTRACT_ERRORS.expenseSubcontractMismatch }] });
    expect(mismatch.subcontractOnWorksite).not.toHaveBeenCalled();
    // A replay naming another contract is another entry.
    expect(sameExpense(askedExpense('ws-1', PAYMENT), askedExpense('ws-1', { ...PAYMENT, subcontractId: 'sc-2' }))).toBe(false);
  });

  it('takes a machine on this worksite on the day of the expense — asked after the key, so a replay never asks', async () => {
    const expenses = port();
    await record(expenses, { ...FUEL, equipmentId: 'm-1' });
    expect(expenses.machinesOn).toHaveBeenCalledWith('ws-1', FUEL.spentOn, 'm-1');
    expect(expenses.record).toHaveBeenCalledWith(expect.objectContaining({ equipmentId: 'm-1' }));
    const none = port({ machinesOn: vi.fn(async () => []) });
    await expect(record(none, { ...FUEL, equipmentId: 'm-1' })).rejects.toMatchObject({ fieldErrors: [{ field: 'equipmentId', code: 'form.errors.invalid' }] });
    expect(none.record).not.toHaveBeenCalled();
    const asked = { ...FUEL, clientId: 'k-1', equipmentId: 'm-1' };
    const again = port({ machinesOn: vi.fn(async () => []), findByClientId: vi.fn(async () => ({ expense: EXPENSE, recorded: askedExpense('ws-1', asked) })) });
    await expect(record(again, asked)).resolves.toMatchObject({ replayed: true });
    expect(again.machinesOn).not.toHaveBeenCalled();
  });

  it('lists the machines of a day of the calendar, and nothing else', async () => {
    const expenses = port();
    const ask = (on: unknown) => new GetExpenseEquipmentHandler(expenses).execute(new GetExpenseEquipmentQuery('ws-1', on));
    await expect(ask('2026-12-05')).resolves.toEqual([MACHINE]);
    expect(expenses.machinesOn).toHaveBeenCalledWith('ws-1', '2026-12-05');
    for (const on of [undefined, '', '2026-02-31', '05/12/2026', ['2026-12-05']]) {
      await expect(ask(on)).rejects.toMatchObject({ fieldErrors: [{ field: 'on', code: 'form.errors.invalid' }] });
    }
  });

  it('takes a receipt only the caller sent', async () => {
    const files = store({ contentType: 'image/jpeg' });
    await record(port(), { ...FUEL, receiptFileId: 'f-1' }, files);
    expect(files.findForWorksite).toHaveBeenCalledWith('f-1', 'ws-1', 'expense_receipt', 'u-1');
  });

  it('records on the worksite, by the caller', async () => {
    const expenses = port();
    await expect(record(expenses)).resolves.toEqual({ expense: EXPENSE, replayed: false });
    expect(expenses.record).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', worksiteId: 'ws-1', recordedById: 'u-1', recordedByLabel: 'Prénom u-1', amount: 350_500 }),
    );
  });

  it('gives back the expense recorded under the key when the same entry comes again — writing nothing', async () => {
    const expenses = port({ findByClientId: vi.fn(async () => ({ expense: EXPENSE, recorded: askedExpense('ws-1', FUEL) })) });
    await expect(record(expenses, { ...FUEL, clientId: 'k-1' })).resolves.toEqual({ expense: EXPENSE, replayed: true });
    expect(expenses.record).not.toHaveBeenCalled();
    // Looked for as the caller's own, on this worksite: a key known elsewhere says nothing.
    expect(expenses.findByClientId).toHaveBeenCalledWith('k-1', 'ws-1', 'u-1');
  });

  it('refuses another entry under a key already used', async () => {
    const expenses = port({ findByClientId: vi.fn(async () => ({ expense: EXPENSE, recorded: askedExpense('ws-1', FUEL) })) });
    await expect(record(expenses, { ...FUEL, amount: 1, clientId: 'k-1' })).rejects.toThrow(ExpenseClientIdTakenException);
    expect(expenses.record).not.toHaveBeenCalled();
  });

  it('sent twice at once: the one that lost the race answers with the other’s', async () => {
    const expenses = port({
      record: vi.fn(async () => {
        throw new Error('unique violation');
      }),
      findByClientId: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ expense: EXPENSE, recorded: askedExpense('ws-1', FUEL) }),
    });
    await expect(record(expenses, { ...FUEL, clientId: 'k-1' })).resolves.toEqual({ expense: EXPENSE, replayed: true });
  });

  it('rethrows a failure that is no race', async () => {
    const failure = new Error('database down');
    const expenses = port({
      record: vi.fn(async () => {
        throw failure;
      }),
    });
    await expect(record(expenses)).rejects.toBe(failure);
  });

  it('books it only on a task of this worksite', async () => {
    const expenses = port({ taskOnWorksite: vi.fn(async () => false) });
    await expect(record(expenses, { ...FUEL, taskId: 't-elsewhere' })).rejects.toThrow(InvalidExpenseException);
    expect(expenses.taskOnWorksite).toHaveBeenCalledWith('t-elsewhere', 'ws-1');
    expect(expenses.record).not.toHaveBeenCalled();
  });

  it('gives an advance only to a worker ever on this worksite — any other, the same 400, nothing written', async () => {
    const expenses = port();
    await record(expenses, ADVANCE);
    expect(expenses.workerOnWorksite).toHaveBeenCalledWith('w-1', 'ws-1');
    expect(expenses.record).toHaveBeenCalledWith(expect.objectContaining({ workerId: 'w-1' }));

    const elsewhere = port({ workerOnWorksite: vi.fn(async () => false) });
    await expect(record(elsewhere, ADVANCE)).rejects.toMatchObject({ fieldErrors: [expect.objectContaining({ field: 'workerId', code: 'form.errors.invalid' })] });
    expect(elsewhere.record).not.toHaveBeenCalled();
  });

  it('takes as receipt only a photo or a PDF sent to this worksite as one', async () => {
    const files = store(null);
    await expect(record(port(), { ...FUEL, receiptFileId: 'a-plan' }, files)).rejects.toThrow(InvalidExpenseException);
    expect(files.findForWorksite).toHaveBeenCalledWith('a-plan', 'ws-1', 'expense_receipt', 'u-1');
    await expect(record(port(), { ...FUEL, receiptFileId: 'f-1' }, store({ contentType: 'text/csv' }))).rejects.toThrow(
      InvalidExpenseException,
    );
    await expect(record(port(), { ...FUEL, receiptFileId: 'f-1' }, store({ contentType: 'application/pdf' }))).resolves.toBeTruthy();
  });
});

const facts = (over: Partial<ExpenseFacts> = {}): ExpenseFacts => ({
  worksiteId: 'ws-1',
  recordedById: 'u-1',
  receiptFileId: 'f-1',
  cancelledAt: null,
  ...over,
});

describe('CancelExpenseHandler', () => {
  it('refuses a reason that says nothing — spaces, invisible marks, fillers — before anything', async () => {
    const expenses = port({ factsOf: vi.fn(async () => facts()) });
    for (const reason of ['', '   ', '\u200B', '\u3164', ' \u3164\u200B\uFFA0 ', '...']) {
      await expect(new CancelExpenseHandler(expenses, accounts).execute(new CancelExpenseCommand('e-1', 'u-2', reason))).rejects.toThrow(
        InvalidExpenseException,
      );
    }
    expect(expenses.cancel).not.toHaveBeenCalled();
  });

  it('cancels with its reason, trimmed, by the caller', async () => {
    const expenses = port({ factsOf: vi.fn(async () => facts()) });
    await new CancelExpenseHandler(expenses, accounts).execute(new CancelExpenseCommand('e-1', 'u-2', ' Saisie en double '));
    expect(expenses.cancel).toHaveBeenCalledWith('e-1', { id: 'u-2', label: 'Prénom u-2' }, 'Saisie en double', expect.any(Date));
  });

  it('answers 404 for an expense it cannot see', async () => {
    await expect(new CancelExpenseHandler(port(), accounts).execute(new CancelExpenseCommand('e-x', 'u-2', 'x'))).rejects.toThrow(
      ResourceNotFoundException,
    );
  });

  it('answers 409 when already cancelled — before, or by someone else meanwhile', async () => {
    const before = port({ factsOf: vi.fn(async () => facts({ cancelledAt: new Date() })) });
    await expect(new CancelExpenseHandler(before, accounts).execute(new CancelExpenseCommand('e-1', 'u-2', 'x'))).rejects.toThrow(
      ExpenseAlreadyCancelledException,
    );
    expect(before.cancel).not.toHaveBeenCalled();
    const meanwhile = port({ factsOf: vi.fn(async () => facts()), cancel: vi.fn(async () => null) });
    await expect(new CancelExpenseHandler(meanwhile, accounts).execute(new CancelExpenseCommand('e-1', 'u-2', 'x'))).rejects.toThrow(
      ExpenseAlreadyCancelledException,
    );
  });
});

describe('the expenses one entered', () => {
  it('are read by their author only', async () => {
    const expenses = port();
    await new GetMyExpensesHandler(expenses).execute(new GetMyExpensesQuery('ws-1', 'u-1'));
    expect(expenses.findMine).toHaveBeenCalledWith('ws-1', 'u-1');
    expect(expenses.listForWorksite).not.toHaveBeenCalled();
  });
});

describe('the receipt', () => {
  const LINK = { url: 'https://files.test/signed', expiresAt: '2026-12-06T10:05:00Z' };
  const reader = (worksiteId: string): IAccessGrant =>
    ({ accesses: [{ permissions: [Permission.EXPENSE_READ], allWorksites: false, worksiteIds: [worksiteId] }] }) as unknown as IAccessGrant;
  const nobody = { accesses: [] } as unknown as IAccessGrant;
  const read = (found: ExpenseFacts | null, userId: string, grant: IAccessGrant, files = store(null, LINK)) =>
    new GetExpenseReceiptHandler(port({ factsOf: vi.fn(async () => found) }), files).execute(
      new GetExpenseReceiptQuery('e-1', userId, grant),
    );

  it('is read with `expense:read` on its worksite, as a receipt of that worksite', async () => {
    const files = store(null, LINK);
    await expect(read(facts({ recordedById: 'someone' }), 'u-2', reader('ws-1'), files)).resolves.toEqual(LINK);
    expect(files.signedLink).toHaveBeenCalledWith('f-1', 'ws-1', 'expense_receipt');
  });

  it('is read by whoever entered it, without `expense:read`', async () => {
    await expect(read(facts(), 'u-1', nobody)).resolves.toEqual(LINK);
  });

  it('is not anyone else’s — nor a reader of another worksite — and looks like no receipt', async () => {
    const files = store(null, LINK);
    await expect(read(facts({ recordedById: 'someone' }), 'u-2', reader('ws-2'), files)).rejects.toThrow(ResourceNotFoundException);
    await expect(read(facts({ recordedById: null }), 'u-2', nobody, files)).rejects.toThrow(ResourceNotFoundException);
    expect(files.signedLink).not.toHaveBeenCalled();
  });

  it('answers the same for no receipt, or no expense', async () => {
    await expect(read(facts({ receiptFileId: null }), 'u-1', nobody)).rejects.toThrow(ResourceNotFoundException);
    await expect(read(null, 'u-1', reader('ws-1'))).rejects.toThrow(ResourceNotFoundException);
  });
});

describe('ExpenseController', () => {
  const reflector = new Reflector();
  const meta = (name: keyof ExpenseController, key: string) => reflector.get(key, ExpenseController.prototype[name]);

  it('asks what each route does, on the worksite concerned', () => {
    expect(meta('list', PERMISSIONS_KEY)).toEqual([Permission.EXPENSE_READ]);
    expect(meta('mine', PERMISSIONS_KEY)).toEqual([Permission.EXPENSE_RECORD]);
    // Who an advance may go to: names, for whoever records — not `worker:read`.
    expect(meta('workers', PERMISSIONS_KEY)).toEqual([Permission.EXPENSE_RECORD]);
    expect(meta('equipment', PERMISSIONS_KEY)).toEqual([Permission.EXPENSE_RECORD]);
    expect(meta('record', PERMISSIONS_KEY)).toEqual([Permission.EXPENSE_RECORD]);
    expect(meta('cancel', PERMISSIONS_KEY)).toEqual([Permission.EXPENSE_MANAGE]);
    expect(meta('cancel', WORKSITE_OF_KEY)).toEqual({ resource: 'expense', param: 'id' });
    // The receipt: seeing the worksite, then its reader or its author — decided by the handler.
    expect(meta('receipt', PERMISSIONS_KEY)).toEqual([Permission.WORKSITE_READ]);
    expect(meta('receipt', WORKSITE_OF_KEY)).toEqual({ resource: 'expense', param: 'id' });
  });

  it('answers 201 for a new expense, 200 for one already recorded under its key', async () => {
    const execute = vi.fn();
    const controller = new ExpenseController({} as never, { execute } as never);
    const reply = { status: vi.fn() };
    execute.mockResolvedValueOnce({ expense: EXPENSE, replayed: false });
    await expect(controller.record('org-1', 'u-1', { accesses: [] } as never, 'ws-1', FUEL as never, reply as never)).resolves.toBe(EXPENSE);
    expect(reply.status).not.toHaveBeenCalled();
    execute.mockResolvedValueOnce({ expense: EXPENSE, replayed: true });
    await controller.record('org-1', 'u-1', { accesses: [] } as never, 'ws-1', FUEL as never, reply as never);
    expect(reply.status).toHaveBeenCalledWith(200);
  });
});
