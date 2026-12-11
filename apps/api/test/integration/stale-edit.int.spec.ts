import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { AcquisitionMethod, UserRole, WorksiteStatus, PayBasis } from '@chantia/shared';
import { StaleEditException } from '../../src/app/shared/domain/exceptions/stale-edit.exception';
import { Equipment } from '../../src/app/equipment/domain/entities/equipment.entity';
import { EquipmentRepository } from '../../src/app/equipment/infrastructure/repositories/equipment.repository';
import { Worksite } from '../../src/app/worksite/domain/entities/worksite.entity';
import { WorksiteRepository } from '../../src/app/worksite/infrastructure/repositories/worksite.repository';
import { DeleteWorksiteCommand } from '../../src/app/worksite/application/commands/delete-worksite.command';
import { DeleteWorksiteHandler } from '../../src/app/worksite/application/commands/delete-worksite.handler';
import { Worker } from '../../src/app/worker/domain/entities/worker.entity';
import { WorkerRepository } from '../../src/app/worker/infrastructure/repositories/worker.repository';
import { harness } from './harness';

/**
 * Two people change the same machine from the copy they each opened: the
 * second is refused, not written over the first — on a real Postgres, where
 * `updated_at` is what Prisma sets and compares.
 */
describe('a machine changed meanwhile', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  async function aMachine() {
    const { organizationId } = await h.company([{ role: UserRole.ADMIN }]);
    const repository = new EquipmentRepository(h.prisma);
    const { id: typeId } = await h.base.equipmentType.findUniqueOrThrow({ where: { code: 'motor_grader' } });
    const created = await h.as(organizationId, () =>
      repository.save(
        Equipment.create({
          id: randomUUID(),
          organizationId,
          typeId,
          designation: 'Niveleuse',
          acquisitionMethod: AcquisitionMethod.CASH_PURCHASE,
          acquisitionDate: '2026-01-01',
          purchasePrice: null,
          usefulLifeMonths: null,
        }),
      ),
    );
    return { organizationId, repository, id: created.id };
  }

  it('writes the first change and refuses the second, made on the same copy', async () => {
    const { organizationId, repository, id } = await aMachine();
    const opened = await h.as(organizationId, () => repository.findById(id));

    const first = await h.as(organizationId, () => repository.save(opened!.with({ designation: 'Niveleuse A' })));
    expect(first.updatedAt!.getTime()).toBeGreaterThan(opened!.updatedAt!.getTime());

    await expect(
      h.as(organizationId, () => repository.save(opened!.with({ status: undefined, notes: 'B' }))),
    ).rejects.toBeInstanceOf(StaleEditException);
    const row = await h.base.equipment.findUniqueOrThrow({ where: { id } });
    expect(row.designation).toBe('Niveleuse A');
    expect(row.notes).toBeNull();

    // Read again, the change goes through.
    const fresh = await h.as(organizationId, () => repository.findById(id));
    await h.as(organizationId, () => repository.save(fresh!.with({ notes: 'B' })));
    expect((await h.base.equipment.findUniqueOrThrow({ where: { id } })).notes).toBe('B');
  });

  it('refuses a price entered on an older copy: neither the machine nor its assignments written', async () => {
    const { organizationId, repository, id } = await aMachine();
    const opened = await h.as(organizationId, () => repository.findById(id));
    await h.as(organizationId, () => repository.save(opened!.with({ designation: 'Niveleuse A' })));

    await expect(
      h.as(organizationId, () =>
        repository.saveAndPriceAssignments(opened!.with({ purchasePrice: 420_000, usefulLifeMonths: 60 })),
      ),
    ).rejects.toBeInstanceOf(StaleEditException);
    const row = await h.base.equipment.findUniqueOrThrow({ where: { id } });
    expect(row.purchasePrice).toBeNull();
    expect(row.designation).toBe('Niveleuse A');
  });
});

describe('a worksite changed meanwhile', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  it('writes the first change and refuses the second, made on the same copy', async () => {
    const { organizationId } = await h.company([{ role: UserRole.ADMIN }]);
    const repository = new WorksiteRepository(h.prisma);
    const id = randomUUID();
    await h.as(organizationId, () =>
      repository.save(Worksite.create({ id, organizationId, code: `RN-${id.slice(0, 6)}`, name: 'RN7', status: WorksiteStatus.IN_PROGRESS })),
    );
    const opened = await h.as(organizationId, () => repository.findById(id));

    await h.as(organizationId, () => repository.save(opened!.with({ name: 'RN7 A' })));
    await expect(h.as(organizationId, () => repository.save(opened!.with({ address: 'B' })))).rejects.toBeInstanceOf(
      StaleEditException,
    );
    const row = await h.base.worksite.findUniqueOrThrow({ where: { id } });
    expect(row.name).toBe('RN7 A');
    expect(row.address).toBeNull();
  });

  it('deletes a worksite changed just before: read again, no 409 for a copy nobody held', async () => {
    const { organizationId } = await h.company([{ role: UserRole.ADMIN }]);
    const repository = new WorksiteRepository(h.prisma);
    const id = randomUUID();
    await h.as(organizationId, () =>
      repository.save(Worksite.create({ id, organizationId, code: `RN-${id.slice(0, 6)}`, name: 'RN7', status: WorksiteStatus.IN_PROGRESS })),
    );
    // Someone else's change lands between the deletion's read and its write.
    const real = repository.findById.bind(repository);
    let first = true;
    repository.findById = async (worksiteId: string) => {
      const read = await real(worksiteId);
      if (first) {
        first = false;
        await repository.save(read!.with({ name: 'RN7 B' }));
      }
      return read;
    };

    await h.as(organizationId, () => new DeleteWorksiteHandler(repository).execute(new DeleteWorksiteCommand(id)));

    const row = await h.base.worksite.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.name).toBe('RN7 B');
  });
});

describe('a worker changed meanwhile', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  it('refuses a raise made on an older copy, and leaves no line in the rate history', async () => {
    const { organizationId } = await h.company([{ role: UserRole.ADMIN }]);
    const repository = new WorkerRepository(h.prisma);
    const id = randomUUID();
    await h.as(organizationId, () => repository.save(Worker.create({ id, organizationId, name: 'Karim', hourlyRate: 18500 })));
    const opened = await h.as(organizationId, () => repository.findById(id));

    await h.as(organizationId, () => repository.save(opened!.with({ name: 'Karim B.' })));
    await expect(
      h.as(organizationId, () => repository.save(opened!.with({ hourlyRate: 21000 }), { pay: { payBasis: PayBasis.HOUR, rate: 21000 }, previousRate: 18500, changedById: null })),
    ).rejects.toBeInstanceOf(StaleEditException);

    const row = await h.base.worker.findUniqueOrThrow({ where: { id } });
    expect(row.name).toBe('Karim B.');
    expect(Number(row.hourlyRate)).toBe(18500);
    expect(await h.base.workerRateChange.count({ where: { workerId: id } })).toBe(0);
  });
});
