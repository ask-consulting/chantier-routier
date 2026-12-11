import { describe, expect, it, vi } from 'vitest';
import { PayBasis, PAYROLL_ERRORS } from '@chantia/shared';
import { WorkerPayException } from '../domain/exceptions/worker-pay.exception';
import { EventBus } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { WorkerDeletedEvent } from '@shared/domain/events/worker-deleted.event';
import { CreateWorkerCommand } from './commands/create-worker.command';
import { CreateWorkerHandler } from './commands/create-worker.handler';
import { DeleteWorkerCommand } from './commands/delete-worker.command';
import { DeleteWorkerHandler } from './commands/delete-worker.handler';
import { UpdateWorkerCommand } from './commands/update-worker.command';
import { UpdateWorkerHandler } from './commands/update-worker.handler';
import { GetWorkerByIdQuery } from './queries/get-worker-by-id.query';
import { GetWorkerRateHistoryHandler } from './queries/get-worker-rate-history.handler';
import { GetWorkerRateHistoryQuery } from './queries/get-worker-rate-history.query';
import { GetWorkerByIdHandler } from './queries/get-worker-by-id.handler';
import { Worker } from '../domain/entities/worker.entity';
import { WorkerRepositoryPort } from '../domain/ports/worker-repository.port';

/**
 * The payroll's load-bearing rule: deleting a worker never removes the row.
 *
 * `timesheets.worker_id` cascades, so an actual `DELETE` would take the hours
 * with it — and with them the labour cost of every worksite this person
 * appeared on. A month closed in March would change value in September,
 * silently. `worker.deleted()` sets `deletedAt` instead; the repository's
 * reads are what keep the row from ever surfacing again (see its own spec).
 *
 * The account is still unlinked, though. From the product's point of view the
 * worker is gone — no list, no lookup, no way back through this API — so
 * `app_users.worker_id` stops pointing at them exactly as it would after a
 * real delete. Only the row survives; the relationship does not.
 */

const ORG = 'org-1';

function existing(overrides: Partial<Worker> = {}): Worker {
  return Worker.create({
    id: 'worker-1',
    organizationId: ORG,
    name: 'Karim Benali',
    qualification: 'Maçon',
    hourlyRate: 18_500,
    active: true,
    ...overrides,
  });
}

function setup(options: { worker?: Worker | null; assignedOtherwise?: boolean } = {}) {
  const saved: Worker[] = [];
  const repository = {
    findById: vi.fn(async (..._args: unknown[]) => (options.worker === undefined ? existing() : options.worker)),
    save: vi.fn(async (worker: Worker) => {
      saved.push(worker);
      return worker;
    }),
    search: vi.fn(),
    assignedOtherwise: vi.fn(async (..._args: unknown[]) => options.assignedOtherwise ?? false),
    listRateHistory: vi.fn(async (..._args: unknown[]) => [{ id: 'r' }]),
  } as unknown as WorkerRepositoryPort;

  const publish = vi.fn();
  const events = { publish } as unknown as EventBus;

  return {
    repository,
    saved,
    publish,
    create: new CreateWorkerHandler(repository),
    update: new UpdateWorkerHandler(repository),
    remove: new DeleteWorkerHandler(repository, events),
    getById: new GetWorkerByIdHandler(repository),
    rateHistory: new GetWorkerRateHistoryHandler(repository),
  };
}

describe('CreateWorkerHandler', () => {
  it('adds somebody to the payroll, active by default', async () => {
    const { create, saved } = setup();

    await create.execute(
      new CreateWorkerCommand(ORG, { name: 'Amina Cherif', hourlyRate: 16 }),
    );

    expect(saved[0].name).toBe('Amina Cherif');
    expect(saved[0].organizationId).toBe(ORG);
    expect(saved[0].active).toBe(true);
    expect(saved[0].qualification).toBeNull();
  });

  it('starts their rate history with the rate they are taken on at', async () => {
    const { create, repository } = setup();

    await create.execute(new CreateWorkerCommand(ORG, { name: 'Amina Cherif', hourlyRate: 16 }, 'u'));

    expect(vi.mocked(repository.save).mock.calls[0]?.[1]).toEqual({ pay: { payBasis: PayBasis.HOUR, rate: 16 }, previousRate: null, changedById: 'u', effectiveFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
  });
});

describe('UpdateWorkerHandler', () => {
  it('refuses a change made on an older copy, and writes one made on the copy as it stands', async () => {
    const readAt = '2026-12-05T10:00:00.000Z';
    const { update, saved } = setup({ worker: existing({ updatedAt: new Date(readAt) }) });

    await expect(
      update.execute(new UpdateWorkerCommand('worker-1', { hourlyRate: 20, expectedUpdatedAt: '2026-12-05T09:00:00.000Z' })),
    ).rejects.toBeInstanceOf(StaleEditException);
    expect(saved).toHaveLength(0);

    await update.execute(new UpdateWorkerCommand('worker-1', { hourlyRate: 20, expectedUpdatedAt: readAt }));
    expect(saved[0].hourlyRate).toBe(20);
  });

  it('deactivates without touching anything else', async () => {
    const { update, saved } = setup();

    await update.execute(new UpdateWorkerCommand('worker-1', { active: false }));

    expect(saved[0].active).toBe(false);
    expect(saved[0].name).toBe('Karim Benali');
    expect(saved[0].hourlyRate).toBe(18_500);
  });

  it('re-rates, and writes the raise in the rate history', async () => {
    const { update, saved, repository } = setup();

    await update.execute(new UpdateWorkerCommand('worker-1', { hourlyRate: 21_000 }, 'u'));

    // The new rate is on the worker, the old one in the history. The days
    // already recorded keep the rate frozen on them: a raise does not change
    // what a closed month cost.
    expect(saved[0].hourlyRate).toBe(21_000);
    expect(vi.mocked(repository.save).mock.calls[0]?.[1]).toEqual({ pay: { payBasis: PayBasis.HOUR, rate: 21_000 }, previousRate: 18_500, changedById: 'u', effectiveFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), reason: null });
  });

  it('pays by the month from today, with its reason — the old hourly rate left behind', async () => {
    const { update, saved, repository } = setup();
    const pay = { payBasis: PayBasis.MONTH, rate: 1_200_000, reason: 'embauche au mois' };

    await update.execute(new UpdateWorkerCommand('worker-1', { pay }, 'u'));

    expect(saved[0].pay).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000 });
    expect(saved[0].hourlyRate).toBeNull();
    expect(vi.mocked(repository.save).mock.calls[0]?.[1]).toMatchObject({ pay: { payBasis: PayBasis.MONTH, rate: 1_200_000 }, previousRate: 18_500, reason: 'embauche au mois' });
  });

  it('keeps the pay in force on the file for a raise dated later: the history only holds it until its day', async () => {
    const { update, saved, repository } = setup({ worker: existing({ pay: { payBasis: PayBasis.MONTH, rate: 1_200_000 } }) });
    const pay = { payBasis: PayBasis.MONTH, rate: 1_400_000, effectiveFrom: '2999-01-01', reason: 'augmentation' };

    await update.execute(new UpdateWorkerCommand('worker-1', { pay, name: 'Karim B.' }, 'u'));

    expect(saved[0].pay).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000 });
    expect(saved[0].name).toBe('Karim B.');
    expect(vi.mocked(repository.save).mock.calls[0]?.[1]).toEqual({
      pay: { payBasis: PayBasis.MONTH, rate: 1_400_000 },
      previousRate: 1_200_000,
      changedById: 'u',
      effectiveFrom: '2999-01-01',
      reason: 'augmentation',
    });
  });

  it('refuses another way of paying dated later — it starts today', async () => {
    const { update, saved } = setup();
    await expect(
      update.execute(new UpdateWorkerCommand('worker-1', { pay: { payBasis: PayBasis.MONTH, rate: 1_200_000, effectiveFrom: '2999-01-01', reason: 'x' } })),
    ).rejects.toMatchObject({ fieldErrors: [expect.objectContaining({ field: 'pay.effectiveFrom', code: PAYROLL_ERRORS.basisChangeFromToday })] });
    expect(saved).toHaveLength(0);
  });

  it('takes a null hourly rate as no change — the pay never taken off the file', async () => {
    const { update, saved, repository } = setup({ worker: existing({ pay: { payBasis: PayBasis.MONTH, rate: 1_200_000 } }) });
    await update.execute(new UpdateWorkerCommand('worker-1', { hourlyRate: null } as never));
    expect(saved[0].pay).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000 });
    expect(vi.mocked(repository.save).mock.calls[0]?.[1]).toBeUndefined();
  });

  it('refuses a pay as the screen does, and a basis changed while assigned another way — nothing written', async () => {
    const pay = { payBasis: PayBasis.MONTH, rate: 1_200_000, reason: 'passage au mois' };
    const refused = setup();
    await expect(refused.update.execute(new UpdateWorkerCommand('worker-1', { pay: { ...pay, reason: undefined } }))).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ field: 'pay.reason', code: PAYROLL_ERRORS.reasonRequired })],
    });
    await expect(refused.update.execute(new UpdateWorkerCommand('worker-1', { pay: { ...pay, effectiveFrom: '2020-01-01' } }))).rejects.toBeInstanceOf(WorkerPayException);

    const assigned = setup({ assignedOtherwise: true });
    await expect(assigned.update.execute(new UpdateWorkerCommand('worker-1', { pay }))).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ field: 'pay.payBasis', code: PAYROLL_ERRORS.monthlyWorkerMode })],
    });
    expect(assigned.repository.assignedOtherwise).toHaveBeenCalledWith('worker-1', PayBasis.MONTH);
    expect([...refused.saved, ...assigned.saved]).toHaveLength(0);
  });

  it('never makes a worker paid by the month or the day paid by the hour from an old client', async () => {
    for (const payBasis of [PayBasis.MONTH, PayBasis.DAY]) {
      const { update, saved } = setup({ worker: existing({ pay: { payBasis, rate: 1_200_000 } }) });
      await expect(update.execute(new UpdateWorkerCommand('worker-1', { hourlyRate: 20 }))).rejects.toBeInstanceOf(WorkerPayException);
      expect(saved).toHaveLength(0);
    }
  });

  it('writes nothing in the history when the rate does not change', async () => {
    const { update, repository } = setup();

    await update.execute(new UpdateWorkerCommand('worker-1', { name: 'Karim B.', hourlyRate: 18_500 }));

    expect(vi.mocked(repository.save).mock.calls[0]?.[1]).toBeUndefined();
  });

  it('tells an empty qualification apart from an unchanged one', async () => {
    const { update, saved } = setup();

    await update.execute(new UpdateWorkerCommand('worker-1', { name: 'Karim B.' }));
    expect(saved[0].qualification).toBe('Maçon');

    await update.execute(new UpdateWorkerCommand('worker-1', { qualification: null }));
    expect(saved[1].qualification).toBeNull();
  });

  it('refuses an unknown worker — another tenant’s included', async () => {
    const { update } = setup({ worker: null });

    await expect(
      update.execute(new UpdateWorkerCommand('worker-1', { active: false })),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

describe('DeleteWorkerHandler', () => {
  it('reads again a worker changed in between, deletes it and says so once', async () => {
    const { remove, repository, publish } = setup();
    vi.mocked(repository.save).mockRejectedValueOnce(new StaleEditException('worker'));

    await remove.execute(new DeleteWorkerCommand('worker-1'));

    expect(repository.findById).toHaveBeenCalledTimes(2);
    expect(repository.save).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('never removes the row — it sets deletedAt', async () => {
    const { remove, saved } = setup();

    await remove.execute(new DeleteWorkerCommand('worker-1'));

    expect(saved[0].deletedAt).toBeInstanceOf(Date);
    expect(saved[0].isDeleted()).toBe(true);
  });

  it('keeps name, rate, qualification and active exactly as they were', async () => {
    const { remove, saved } = setup();

    await remove.execute(new DeleteWorkerCommand('worker-1'));

    expect(saved[0].name).toBe('Karim Benali');
    expect(saved[0].hourlyRate).toBe(18_500);
    expect(saved[0].qualification).toBe('Maçon');
    expect(saved[0].active).toBe(true);
  });

  it('unlinks the account regardless — the worker is gone from the product’s point of view', async () => {
    const { remove, publish } = setup();

    await remove.execute(new DeleteWorkerCommand('worker-1'));

    expect(publish).toHaveBeenCalledWith(new WorkerDeletedEvent('worker-1', ORG));
  });

  it('refuses an unknown worker — another tenant’s, or already deleted', async () => {
    const { remove, saved, publish } = setup({ worker: null });

    // `findById` already excludes soft-deleted rows, so this is also what
    // deleting twice looks like: the second call finds nothing.
    await expect(remove.execute(new DeleteWorkerCommand('worker-1'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    expect(saved).toHaveLength(0);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('GetWorkerByIdHandler', () => {
  it('returns the worker', async () => {
    const { getById } = setup();

    expect((await getById.execute(new GetWorkerByIdQuery('worker-1'))).name).toBe('Karim Benali');
  });

  it('answers "not found" for another tenant’s row, never "forbidden"', async () => {
    const { getById } = setup({ worker: null });

    // The tenant filter made it invisible; saying "forbidden" would confirm it
    // exists to somebody who guessed an id.
    await expect(getById.execute(new GetWorkerByIdQuery('worker-1'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});

describe('GetWorkerRateHistoryHandler', () => {
  it('reads the history of a worker who exists, and 404 otherwise', async () => {
    await expect(setup().rateHistory.execute(new GetWorkerRateHistoryQuery('worker-1'))).resolves.toEqual([
      { id: 'r' },
    ]);
    await expect(
      setup({ worker: null }).rateHistory.execute(new GetWorkerRateHistoryQuery('x')),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});
