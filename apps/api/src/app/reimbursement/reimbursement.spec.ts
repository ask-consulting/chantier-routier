import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { IAccessGrant, IReimbursement, Permission, REIMBURSEMENT_ERRORS } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { CancelReimbursementCommand, CancelReimbursementHandler, RecordReimbursementCommand, RecordReimbursementHandler } from './application/reimbursement.handlers';
import { isCalendarDay, sameAsked } from './domain/reimbursement';
import type { ReimbursementPort } from './domain/reimbursement.port';
import { ReimbursementController } from './presentation/reimbursement.controller';

const paid = (amount: number, extra: Partial<IReimbursement> = {}): IReimbursement => ({
  id: `r-${amount}`,
  userId: 'sami',
  amount,
  paidOn: '2026-11-20',
  via: 'hand',
  byLabel: 'Chef',
  cancelledAt: null,
  cancelledByLabel: null,
  cancelReason: null,
  ...extra,
});

describe('a paying back', () => {
  it('reads a day of the calendar only, and compares what was asked under a key', () => {
    expect(['2026-11-30', '2026-02-30', '2026-1-01', 'x'].map(isCalendarDay)).toEqual([true, false, false, false]);
    const asked = { userId: 'sami', amount: 10, paidOn: '2026-11-20', via: 'hand' as const };
    expect(sameAsked(paid(10), asked)).toBe(true);
    expect(sameAsked(paid(10, { via: 'payroll' }), asked)).toBe(false);
  });
});

describe('the handlers', () => {
  const port = {
    people: vi.fn(async (userId?: string) => [{ userId: 'sami', label: 'Sami' }, { userId: 'gone', label: '' }].filter((one) => !userId || one.userId === userId)),
    record: vi.fn(),
    cancel: vi.fn(),
  } satisfies ReimbursementPort;
  const accounts = { activeNames: vi.fn(async (ids: readonly string[]) => (ids.includes('sami') ? [{ id: 'sami', firstName: 'Sami', lastName: 'T.' }] : [])) };
  const workers = { linkedWorkers: vi.fn(async (): Promise<{ id: string; workerId: string }[]> => []) };

  it('says each refusal of a paying back by its code', async () => {
    const record = new RecordReimbursementHandler(port, accounts, workers);
    const asked = (data: object = {}) =>
      record.execute(new RecordReimbursementCommand('org', 'sami', { userId: 'sami', amount: 10, paidOn: '2026-11-20', via: 'hand', clientId: 'k', ...data }));
    const code = (work: Promise<unknown>) => work.catch((error: { fieldErrors: { code: string }[] }) => error.fieldErrors[0]!.code);
    expect(await code(asked({ paidOn: '2026-02-30' }))).toBe(REIMBURSEMENT_ERRORS.invalid);
    expect(await code(asked({ via: 'payroll' }))).toBe(REIMBURSEMENT_ERRORS.notAWorker);
    for (const [outcome, expected] of [
      ['overOwed', REIMBURSEMENT_ERRORS.overOwed],
      ['monthClosed', REIMBURSEMENT_ERRORS.monthClosed],
      ['clientIdTaken', REIMBURSEMENT_ERRORS.clientIdTaken],
    ] as const) {
      port.record.mockResolvedValueOnce(outcome);
      expect(await code(asked())).toBe(expected);
    }
    workers.linkedWorkers.mockResolvedValueOnce([{ id: 'sami', workerId: 'w' }]);
    port.record.mockResolvedValueOnce({ reimbursement: paid(10), replayed: false });
    await asked({ via: 'payroll' });
    expect(port.record).toHaveBeenLastCalledWith(expect.objectContaining({ workerId: 'w', by: { id: 'sami', label: 'Sami T.' } }));

    const cancel = new CancelReimbursementHandler(port, accounts);
    const cancelling = () => cancel.execute(new CancelReimbursementCommand('org', 'r', 'sami', { reason: 'double' }));
    port.cancel.mockResolvedValueOnce('unknown');
    await expect(cancelling()).rejects.toBeInstanceOf(ResourceNotFoundException);
    for (const [outcome, expected] of [
      ['alreadyCancelled', REIMBURSEMENT_ERRORS.alreadyCancelled],
      ['monthClosed', REIMBURSEMENT_ERRORS.monthClosed],
    ] as const) {
      port.cancel.mockResolvedValueOnce(outcome);
      expect(await code(cancelling())).toBe(expected);
    }
    port.cancel.mockResolvedValueOnce(paid(10));
    await expect(cancelling()).resolves.toMatchObject({ amount: 10 });
  });
});

describe('the routes', () => {
  const run = vi.fn(async () => ({ reimbursement: paid(10), replayed: true }));
  const controller = new ReimbursementController({ execute: run } as never);
  const grant = (permissions: Permission[], allWorksites = true) => ({ accesses: [{ permissions, allWorksites, worksiteIds: allWorksites ? [] : ['w'] }] }) as unknown as IAccessGrant;

  it('asks the whole company, and answers 200 to a request sent again', async () => {
    const reply = { status: vi.fn() };
    await controller.record({} as never, 'org', 'me', grant([Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE]), reply as never);
    expect(reply.status).toHaveBeenCalledWith(200);
    await expect(controller.record({} as never, 'org', 'me', grant([Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE], false), reply as never)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
