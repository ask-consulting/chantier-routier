import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Supplier } from '../../domain/entities/supplier.entity';
import { SupplierTaxIdTakenException } from '../../domain/exceptions/supplier.exceptions';
import { SupplierRepository } from './supplier.repository';

const row = {
  id: 's-1',
  organizationId: 'org-1',
  name: 'Carrière Ben Arous',
  taxId: '1234567A/M/000',
  phone: null,
  email: null,
  address: null,
  notes: null,
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

/** What the repository hands Prisma, as far as these tests read it. */
type Query = { where: Record<string, unknown> & { OR?: unknown[] } };

function build(upsert = vi.fn(async (..._args: unknown[]) => row)) {
  const supplier = {
    findMany: vi.fn(async (_query: Query) => [row]),
    count: vi.fn(async (_query: Query) => 1),
    findFirst: vi.fn(async (..._args: unknown[]) => row),
    upsert,
  };
  return { supplier, repo: new SupplierRepository({ supplier } as unknown as TenantPrismaClient) };
}

describe('SupplierRepository', () => {
  it('reads only current suppliers, and names no tenant — the extension adds it', async () => {
    const { supplier, repo } = build();
    await repo.search({ filters: { search: 'ben' } });
    await repo.findById('s-1');

    const listWhere = supplier.findMany.mock.calls[0][0].where;
    expect(listWhere.deletedAt).toBeNull();
    expect(listWhere).not.toHaveProperty('organizationId');
    expect(supplier.count.mock.calls[0][0].where.deletedAt).toBeNull();
    expect(supplier.findFirst).toHaveBeenCalledWith({ where: { id: 's-1', deletedAt: null } });
  });

  it('looks the tax id up in its stored spelling, the other fields as typed', async () => {
    const { supplier, repo } = build();
    await repo.search({ filters: { search: '1234567 a/m' } });
    expect(supplier.findMany.mock.calls[0][0].where.OR).toEqual([
      { name: { contains: '1234567 a/m', mode: 'insensitive' } },
      { phone: { contains: '1234567 a/m', mode: 'insensitive' } },
      { taxId: { contains: '1234567A/M' } },
    ]);
  });

  it.each([['uq_suppliers_organization_id_tax_id'], [['organization_id', 'tax_id']]])(
    'turns a clash on the tax id index (%j) into a 409 the form can show',
    async (target) => {
      const clash = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target } });
      const { repo } = build(vi.fn(async (..._args: unknown[]) => Promise.reject(clash)));
      await expect(repo.save(Supplier.create({ ...row }))).rejects.toThrow(SupplierTaxIdTakenException);
    },
  );

  it('leaves a clash on any other unique index as it is', async () => {
    const clash = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target: 'pk_suppliers' } });
    const { repo } = build(vi.fn(async (..._args: unknown[]) => Promise.reject(clash)));
    await expect(repo.save(Supplier.create({ ...row }))).rejects.toBe(clash);
  });

  it('lets any other database error through', async () => {
    const { repo } = build(vi.fn(async (..._args: unknown[]) => Promise.reject(new Error('down'))));
    await expect(repo.save(Supplier.create({ ...row }))).rejects.toThrow('down');
  });
});
