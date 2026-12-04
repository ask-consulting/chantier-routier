import { describe, expect, it, vi } from 'vitest';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { Supplier } from '../domain/entities/supplier.entity';
import { SupplierRepositoryPort } from '../domain/ports/supplier-repository.port';
import { CreateSupplierCommand, DeleteSupplierCommand, UpdateSupplierCommand } from './commands/supplier.commands';
import { CreateSupplierHandler, DeleteSupplierHandler, UpdateSupplierHandler } from './commands/supplier.handlers';
import { GetSupplierByIdHandler, GetSupplierByIdQuery } from './queries/supplier.queries';

const existing = Supplier.create({ id: 's-1', organizationId: 'org-1', name: 'Quincaillerie Sfax', taxId: '1111111A/M/000' });

function repository(found: Supplier | null = existing): SupplierRepositoryPort & { save: ReturnType<typeof vi.fn> } {
  return {
    search: vi.fn(),
    findById: vi.fn(async (..._args: unknown[]) => found),
    save: vi.fn(async (supplier: Supplier) => supplier),
  };
}

describe('supplier handlers', () => {
  it('creates in the caller’s organization, with a fresh id and a normalized tax id', async () => {
    const repo = repository();
    const created = await new CreateSupplierHandler(repo).execute(
      new CreateSupplierCommand('org-1', { name: 'Ciments de Bizerte', taxId: '2222222b/a/m/000' }),
    );
    expect(created.organizationId).toBe('org-1');
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.taxId).toBe('2222222B/A/M/000');
    expect(repo.save).toHaveBeenCalledWith(created);
  });

  it('updates only the fields sent', async () => {
    const repo = repository();
    const updated = await new UpdateSupplierHandler(repo).execute(new UpdateSupplierCommand('s-1', { phone: '74 000 000' }));
    expect(updated.fields.phone).toBe('74 000 000');
    expect(updated.taxId).toBe('1111111A/M/000');
  });

  it('soft-deletes instead of removing', async () => {
    const repo = repository();
    const deleted = await new DeleteSupplierHandler(repo).execute(new DeleteSupplierCommand('s-1'));
    expect(deleted.isDeleted()).toBe(true);
    expect(repo.save).toHaveBeenCalledWith(deleted);
  });

  it('answers 404 for an unknown supplier — another tenant’s included — on every route by id', async () => {
    const repo = repository(null);
    await expect(new GetSupplierByIdHandler(repo).execute(new GetSupplierByIdQuery('x'))).rejects.toThrow(ResourceNotFoundException);
    await expect(new UpdateSupplierHandler(repo).execute(new UpdateSupplierCommand('x', { name: 'a' }))).rejects.toThrow(ResourceNotFoundException);
    await expect(new DeleteSupplierHandler(repo).execute(new DeleteSupplierCommand('x'))).rejects.toThrow(ResourceNotFoundException);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
