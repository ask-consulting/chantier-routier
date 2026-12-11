import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialUnit } from '@chantia/shared';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { ConsumptionClientIdClash, NewConsumption } from '../domain/consumption.port';
import { ConsumptionRepository } from './consumption.repository';
import { ActivityLog } from '@shared/activity/activity-log';

/** Each outcome of the repository, its rows given — the real locks and keys in consumptions-http.int. */
describe('the consumptions, the repository', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'l1',
    organizationId: 'o',
    worksiteId: 'w',
    taskId: 't',
    catalogMaterialId: 'c',
    materialId: null,
    quantity: new Prisma.Decimal('12.5'),
    usedOn: new Date('2026-12-07T00:00:00Z'),
    clientId: 'k',
    requestDigest: 'd',
    recordedById: 'u',
    recordedByLabel: 'Ali B.',
    recordedAt: new Date('2026-12-07T08:00:00Z'),
    cancelledAt: null,
    cancelledById: null,
    cancelledByLabel: null,
    replacedById: null,
    catalogMaterial: { unit: MaterialUnit.TONNE, translations: [{ locale: 'fr', label: 'Grave' }] },
    material: null,
    replaces: null,
    ...over,
  });
  const tx = {
    $queryRaw: vi.fn(),
    worksiteTask: { count: vi.fn(), findFirst: vi.fn() },
    materialConsumption: { create: vi.fn(), update: vi.fn() },
  };
  const prisma = {
    catalogMaterial: { findUnique: vi.fn() },
    material: { findFirst: vi.fn() },
    materialConsumption: { findFirst: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  };
  const repository = new ConsumptionRepository(prisma as unknown as TenantPrismaClient);
  const line: NewConsumption = {
    organizationId: 'o',
    worksiteId: 'w',
    taskId: 't',
    material: { kind: 'own', id: 'm', unit: MaterialUnit.TONNE },
    quantity: 2,
    usedOn: '2026-12-07',
    clientId: 'k2',
    requestDigest: 'd2',
    author: { id: 'u', label: 'Ali B.' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    tx.$queryRaw.mockReset();
    tx.worksiteTask.count.mockReset().mockResolvedValue(0);
    tx.worksiteTask.findFirst.mockReset().mockResolvedValue({ label: 'Couche de base' });
    vi.spyOn(ActivityLog, 'record').mockResolvedValue();
    tx.materialConsumption.create.mockReset().mockResolvedValue(row({ id: 'l2', catalogMaterialId: null, materialId: 'm', catalogMaterial: null, material: { unit: MaterialUnit.TONNE, label: 'Grave locale' } }));
    tx.materialConsumption.update.mockReset().mockResolvedValue(row({ cancelledAt: new Date('2026-12-07T09:00:00Z'), cancelledByLabel: 'Ali B.' }));
  });

  it('finds a material in the catalog first, then among the company’s own not archived', async () => {
    prisma.catalogMaterial.findUnique.mockResolvedValueOnce({ id: 'c', unit: 't' });
    prisma.material.findFirst.mockResolvedValueOnce(null);
    expect(await repository.usableMaterial('c')).toEqual({ kind: 'catalog', id: 'c', unit: 't' });
    prisma.catalogMaterial.findUnique.mockResolvedValueOnce(null);
    prisma.material.findFirst.mockResolvedValueOnce({ id: 'm', unit: 'm3' });
    expect(await repository.usableMaterial('m')).toEqual({ kind: 'own', id: 'm', unit: 'm3' });
    expect(prisma.material.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'm', deletedAt: null } }));
    prisma.catalogMaterial.findUnique.mockResolvedValueOnce(null);
    prisma.material.findFirst.mockResolvedValueOnce(null);
    expect(await repository.usableMaterial('x')).toBeNull();
  });

  it('reads a line under its key as plain values: its words, its replaced line, none', async () => {
    prisma.materialConsumption.findFirst.mockResolvedValueOnce(row({ replaces: { id: 'l0' } }));
    expect(await repository.findByClientId('k')).toEqual({
      line: expect.objectContaining({ id: 'l1', materialId: 'c', labels: { fr: 'Grave' }, label: null, unit: 't', quantity: 12.5, usedOn: '2026-12-07', cancelledAt: null }),
      worksiteId: 'w',
      authorId: 'u',
      requestDigest: 'd',
      replacesId: 'l0',
    });
    prisma.materialConsumption.findFirst.mockResolvedValueOnce(row());
    expect((await repository.findByClientId('k'))?.replacesId).toBeNull();
    prisma.materialConsumption.findFirst.mockResolvedValueOnce(null);
    expect(await repository.findByClientId('k')).toBeNull();
  });

  it('reads a line’s worksite, day and state; none', async () => {
    prisma.materialConsumption.findFirst.mockResolvedValueOnce({ worksiteId: 'w', usedOn: new Date('2026-12-06T00:00:00Z'), cancelledAt: new Date() });
    expect(await repository.findLine('l1')).toEqual({ worksiteId: 'w', usedOn: '2026-12-06', cancelled: true });
    prisma.materialConsumption.findFirst.mockResolvedValueOnce({ worksiteId: 'w', usedOn: new Date('2026-12-06T00:00:00Z'), cancelledAt: null });
    expect((await repository.findLine('l1'))?.cancelled).toBe(false);
    prisma.materialConsumption.findFirst.mockResolvedValueOnce(null);
    expect(await repository.findLine('l1')).toBeNull();
  });

  it('records under the task’s lock: the line, or what the task refuses', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ status: 'in_progress' }]);
    expect(await repository.record(line)).toMatchObject({ id: 'l2', materialId: 'm', label: 'Grave locale', labels: {} });
    expect(tx.materialConsumption.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ materialId: 'm', clientId: 'k2' }) }));
    tx.$queryRaw.mockResolvedValueOnce([]);
    expect(await repository.record(line)).toBe('unknown');
    tx.$queryRaw.mockResolvedValueOnce([{ status: 'completed' }]);
    expect(await repository.record(line)).toBe('completed');
    tx.$queryRaw.mockResolvedValueOnce([{ status: 'in_progress' }]);
    tx.worksiteTask.count.mockResolvedValueOnce(1);
    expect(await repository.record(line)).toBe('hasChildren');
    tx.$queryRaw.mockResolvedValueOnce([{ status: 'in_progress' }]);
    await repository.record({ ...line, material: { kind: 'catalog', id: 'c', unit: MaterialUnit.TONNE } });
    expect(tx.materialConsumption.create).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ catalogMaterialId: 'c' }) }));
  });

  it('says a key taken meanwhile as such, and passes on anything else', async () => {
    tx.$queryRaw.mockResolvedValue([{ status: 'in_progress' }]);
    tx.materialConsumption.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target: 'uq_material_consumptions_organization_id_client_id' } }));
    await expect(repository.record(line)).rejects.toBeInstanceOf(ConsumptionClientIdClash);
    const other = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: {} });
    tx.materialConsumption.create.mockRejectedValueOnce(other);
    await expect(repository.record(line)).rejects.toBe(other);
    const down = new Error('down');
    tx.materialConsumption.create.mockRejectedValueOnce(down);
    await expect(repository.record(line)).rejects.toBe(down);
  });

  it('cancels under the line’s lock, in the company: the line, or what the lock found', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ cancelled: false, status: 'in_progress' }]);
    expect(await repository.cancel('l1', 'o', { id: 'u', label: 'Ali B.' })).toMatchObject({ id: 'l1', cancelledByLabel: 'Ali B.', cancelledAt: '2026-12-07T09:00:00.000Z' });
    tx.$queryRaw.mockResolvedValueOnce([]);
    expect(await repository.cancel('l1', 'o', { id: 'u', label: 'Ali B.' })).toBe('unknown');
    tx.$queryRaw.mockResolvedValueOnce([{ cancelled: true, status: 'in_progress' }]);
    expect(await repository.cancel('l1', 'o', { id: 'u', label: 'Ali B.' })).toBe('cancelled');
    tx.$queryRaw.mockResolvedValueOnce([{ cancelled: false, status: 'completed' }]);
    expect(await repository.cancel('l1', 'o', { id: 'u', label: 'Ali B.' })).toBe('completed');
    expect(tx.materialConsumption.update).toHaveBeenCalledTimes(1);
  });

  it('replaces under both locks, the line first: the new line linked, or what either refuses', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ cancelled: false, status: 'in_progress' }]).mockResolvedValueOnce([{ status: 'in_progress' }]);
    expect(await repository.replace('l1', line)).toMatchObject({ id: 'l2' });
    expect(tx.materialConsumption.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'l1' }, data: expect.objectContaining({ replacedById: 'l2', cancelledByLabel: 'Ali B.' }) }));
    tx.$queryRaw.mockResolvedValueOnce([{ cancelled: true, status: 'in_progress' }]);
    expect(await repository.replace('l1', line)).toBe('cancelled');
    tx.$queryRaw.mockResolvedValueOnce([{ cancelled: false, status: 'in_progress' }]).mockResolvedValueOnce([]);
    expect(await repository.replace('l1', line)).toBe('unknown');
    expect(tx.materialConsumption.create).toHaveBeenCalledTimes(1);
  });

  it('names the company on every table its locks read, raw SQL escaping the tenant filter', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ status: 'in_progress' }]);
    await repository.record(line);
    tx.$queryRaw.mockResolvedValueOnce([{ cancelled: false, status: 'in_progress' }]);
    await repository.cancel('l1', 'o', { id: 'u', label: 'Ali B.' });
    for (const [strings, ...values] of tx.$queryRaw.mock.calls as [TemplateStringsArray, ...unknown[]][]) {
      const sql = strings.join('?');
      for (const alias of sql.match(/"public"\."[a-z_]+" "([a-z])"/g)!.map((table) => table.slice(-2, -1))) {
        expect(sql).toContain(`"${alias}"."organization_id" = ?`);
      }
      expect(values).toContain('o');
    }
  });

  it('lists a period, one task’s if named, the cancelled ones too', async () => {
    prisma.materialConsumption.findMany.mockResolvedValue([row({ cancelledAt: new Date('2026-12-07T09:00:00Z'), material: { unit: MaterialUnit.TONNE, label: 'x' }, catalogMaterial: null, catalogMaterialId: null, materialId: 'm' })]);
    expect(await repository.list('w', '2026-12-01', '2026-12-07', 't')).toEqual([expect.objectContaining({ materialId: 'm', label: 'x', labels: {}, cancelledAt: '2026-12-07T09:00:00.000Z' })]);
    expect(prisma.materialConsumption.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ worksiteId: 'w', taskId: 't' }) }));
    await repository.list('w', '2026-12-01', '2026-12-07');
    expect(prisma.materialConsumption.findMany.mock.lastCall![0].where).not.toHaveProperty('taskId');
  });
});
