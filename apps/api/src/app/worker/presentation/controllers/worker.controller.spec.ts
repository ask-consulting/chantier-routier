import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { IAccessGrant, Permission } from '@chantia/shared';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CreateWorkerCommand } from '../../application/commands/create-worker.command';
import { DeleteWorkerCommand } from '../../application/commands/delete-worker.command';
import { UpdateWorkerCommand } from '../../application/commands/update-worker.command';
import { GetWorkerByIdQuery } from '../../application/queries/get-worker-by-id.query';
import { GetWorkersQuery } from '../../application/queries/get-workers.query';
import { Worker } from '../../domain/entities/worker.entity';
import { RateWithoutBudgetException } from '../../domain/exceptions/rate-without-budget.exception';
import { WorkerController } from './worker.controller';

/**
 * What actually leaves the server, and what the controller passes down.
 *
 * The property this file exists for: **a worker never carries anything that
 * could sign in.** An HR record and an account are two different things about
 * the same person, and the day somebody adds an email to the payroll to save a
 * join, this is what should refuse.
 *
 * The second one is the tenant: reads take no organization at all — the Prisma
 * layer scopes them from the token — and only the creation names it. A query
 * that grew an `organizationId` parameter would mean two mechanisms for one
 * rule, which is how a leak starts.
 */

/** Who reads: the budget on every worksite, on one only, or not at all. */
const budgetEverywhere: IAccessGrant = {
  accesses: [{ permissions: [Permission.WORKER_READ, Permission.BUDGET_READ], allWorksites: true, worksiteIds: [] }],
};
const budgetOnOne: IAccessGrant = {
  accesses: [
    { permissions: [Permission.WORKER_READ], allWorksites: true, worksiteIds: [] },
    { permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['ws-1'] },
  ],
};
const noBudget: IAccessGrant = {
  accesses: [{ permissions: [Permission.WORKER_READ], allWorksites: true, worksiteIds: [] }],
};

function aWorker(): Worker {
  return Worker.create({
    id: 'worker-1',
    organizationId: 'org-1',
    name: 'Karim Benali',
    qualification: 'Maçon',
    hourlyRate: 18.5,
    active: true,
    createdAt: new Date('2026-09-01T00:00:00Z'),
  });
}

/** The serialised payload is the contract; the DTO instance is not. */
function onTheWire(dto: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(dto)) as Record<string, unknown>;
}

function build(worker = aWorker()) {
  const queryBus = {
    execute: vi.fn().mockResolvedValue({ items: [worker], total: 1, page: 1, limit: 20 }),
  } as unknown as QueryBus;
  const commandBus = { execute: vi.fn().mockResolvedValue(worker) } as unknown as CommandBus;

  return { queryBus, commandBus, controller: new WorkerController(queryBus, commandBus) };
}

describe('WorkerController', () => {
  it('returns an HR record and nothing that could authenticate', async () => {
    const { controller } = build();

    const page = await controller.findAll(budgetEverywhere, {});
    const payload = onTheWire(page.items[0]);

    expect(payload).toMatchObject({
      id: 'worker-1',
      name: 'Karim Benali',
      qualification: 'Maçon',
      hourlyRate: 18.5,
      active: true,
    });
    // No email, no role, no password — a worker is not an account.
    for (const forbidden of ['email', 'role', 'passwordHash', 'password', 'locale']) {
      expect(payload).not.toHaveProperty(forbidden);
    }
  });

  it('passes the filters down without inventing a tenant', async () => {
    const { controller, queryBus } = build();

    await controller.findAll(budgetEverywhere, { search: 'maçon', active: true, page: 2, sortField: 'name' });

    const query = (queryBus.execute as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as GetWorkersQuery;
    expect(query.params.filters).toEqual({ search: 'maçon', active: true });
    expect(query.params.page).toBe(2);
    expect(query.params.sort).toEqual({ field: 'name', order: 'asc' });
    // Reads are scoped by the Prisma extension from the token — never by a
    // parameter a caller could set.
    expect(JSON.stringify(query)).not.toContain('organizationId');
  });

  it('reads one worker by id', async () => {
    const { controller, queryBus } = build();
    (queryBus.execute as ReturnType<typeof vi.fn>).mockResolvedValue(aWorker());

    const worker = await controller.findOne(budgetEverywhere, 'worker-1');

    expect(worker.name).toBe('Karim Benali');
    expect(
      ((queryBus.execute as ReturnType<typeof vi.fn>).mock.calls[0][0] as GetWorkerByIdQuery)
        .workerId,
    ).toBe('worker-1');
  });

  it('names the organization on creation, and takes it from the token', async () => {
    const { controller, commandBus } = build();

    await controller.create('org-1', 'user-1', budgetEverywhere, { name: 'Amina Cherif', hourlyRate: 16 });

    const command = (commandBus.execute as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as CreateWorkerCommand;
    expect(command).toBeInstanceOf(CreateWorkerCommand);
    // The row itself carries the column, so the write is the one place that
    // names it — and the value comes from `@CurrentUser`, not from the body.
    expect(command.organizationId).toBe('org-1');
    expect(command.data.name).toBe('Amina Cherif');
    // Who added them: the first line of their rate history.
    expect(command.changedById).toBe('user-1');
  });

  it('sends a deactivation as an ordinary update', async () => {
    const { controller, commandBus } = build();

    await controller.update('user-1', budgetEverywhere, 'worker-1', { active: false });

    const command = (commandBus.execute as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as UpdateWorkerCommand;
    expect(command.workerId).toBe('worker-1');
    expect(command.data).toEqual({ active: false });
    expect(command.changedById).toBe('user-1');
  });

  it('deletes through the soft-delete command, and returns nothing to reach', async () => {
    const { controller, commandBus } = build();

    const result = await controller.remove('worker-1');

    expect((commandBus.execute as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBeInstanceOf(
      DeleteWorkerCommand,
    );
    // 204: the row survives behind the scenes, but there is nothing left the
    // caller can do with it through this API.
    expect(result).toBeUndefined();
  });

  describe('the rate is the company’s money', () => {
    it('leaves it out without budget:read, on the list and on one worker', async () => {
      const { controller, queryBus } = build();

      const page = await controller.findAll(noBudget, {});
      expect(onTheWire(page.items[0])).not.toHaveProperty('hourlyRate');

      (queryBus.execute as ReturnType<typeof vi.fn>).mockResolvedValue(aWorker());
      expect(onTheWire(await controller.findOne(noBudget, 'worker-1'))).not.toHaveProperty('hourlyRate');
    });

    it('leaves it out with budget:read on one worksite only', async () => {
      const { controller, queryBus } = build();

      const page = await controller.findAll(budgetOnOne, {});
      expect(onTheWire(page.items[0])).not.toHaveProperty('hourlyRate');

      (queryBus.execute as ReturnType<typeof vi.fn>).mockResolvedValue(aWorker());
      expect(onTheWire(await controller.findOne(budgetOnOne, 'worker-1'))).not.toHaveProperty('hourlyRate');
    });

    it('leaves it out of a write’s answer too', async () => {
      const { controller } = build();

      const updated = await controller.update('user-1', noBudget, 'worker-1', { active: false });
      expect(onTheWire(updated)).not.toHaveProperty('hourlyRate');
    });

    it('lets only whoever reads it everywhere write a rate', async () => {
      const { controller, commandBus } = build();

      for (const grant of [noBudget, budgetOnOne]) {
        await expect(
          controller.create('org-1', 'user-1', grant, { name: 'Amina Cherif', hourlyRate: 16 }),
        ).rejects.toBeInstanceOf(RateWithoutBudgetException);
        await expect(controller.update('user-1', grant, 'worker-1', { hourlyRate: 20 })).rejects.toBeInstanceOf(
          RateWithoutBudgetException,
        );
      }
      expect(commandBus.execute).not.toHaveBeenCalled();
    });

    it('gives the rate history only with budget:read on every worksite', async () => {
      const { controller, queryBus } = build();
      (queryBus.execute as ReturnType<typeof vi.fn>).mockResolvedValue([]);

      await expect(controller.rateHistory(noBudget, 'worker-1')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(controller.rateHistory(budgetOnOne, 'worker-1')).rejects.toBeInstanceOf(ForbiddenException);
      expect(queryBus.execute).not.toHaveBeenCalled();

      await expect(controller.rateHistory(budgetEverywhere, 'worker-1')).resolves.toEqual([]);
    });

    it('names in the history only the worksites the reader sees', async () => {
      const { controller, queryBus } = build();
      const line = (worksiteId: string | null) => ({
        id: `l-${worksiteId}`,
        workerId: 'worker-1',
        worksiteId,
        worksiteName: worksiteId ? `Chantier ${worksiteId}` : null,
        taskId: worksiteId ? 't' : null,
        taskLabel: worksiteId ? 'Fondations' : null,
      });
      (queryBus.execute as ReturnType<typeof vi.fn>).mockResolvedValue([line(null), line('ws-1'), line('ws-2')]);
      const reader: IAccessGrant = {
        accesses: [
          { permissions: [Permission.BUDGET_READ], allWorksites: true, worksiteIds: [] },
          { permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['ws-1'] },
        ],
      };

      const history = await controller.rateHistory(reader, 'worker-1');

      expect(history.map((entry) => [entry.worksiteName, entry.taskLabel])).toEqual([
        [null, null],
        ['Chantier ws-1', 'Fondations'],
        [null, null],
      ]);
      // The rate and the id stay: the reader reads the budget everywhere.
      expect(history[2]).toMatchObject({ worksiteId: 'ws-2' });
    });
  });
});
