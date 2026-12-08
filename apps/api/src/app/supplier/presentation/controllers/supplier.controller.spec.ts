import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { Permission } from '@chantia/shared';
import { PERMISSIONS_KEY } from '@shared/auth/require-permissions.decorator';
import { GetSuppliersQuery } from '../../application/queries/supplier.queries';
import { Supplier } from '../../domain/entities/supplier.entity';
import { GetSuppliersDto } from '../dto/supplier.dto';
import { SupplierController } from './supplier.controller';

const supplier = Supplier.create({
  id: 's-1',
  organizationId: 'org-1',
  name: 'Carrière Ben Arous',
  createdAt: new Date('2026-12-04T08:00:00Z'),
});

function build() {
  const queryBus = {
    execute: vi.fn(async (query: unknown) =>
      query instanceof GetSuppliersQuery ? { items: [supplier], total: 1, page: 1, limit: 20 } : supplier,
    ),
  };
  const controller = new SupplierController(
    queryBus as unknown as QueryBus,
    { execute: vi.fn(async (..._args: unknown[]) => supplier) } as unknown as CommandBus,
  );
  return { queryBus, controller };
}

describe('SupplierController', () => {
  it('lists with the search passed through and the response shaped', async () => {
    const { controller, queryBus } = build();
    const result = await controller.findAll(Object.assign(new GetSuppliersDto(), { search: 'ben', sortField: 'name' }));

    const query = queryBus.execute.mock.calls[0][0] as GetSuppliersQuery;
    expect(query.params.filters).toEqual({ search: 'ben' });
    expect(query.params.sort).toEqual({ field: 'name', order: 'asc' });
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ id: 's-1', name: 'Carrière Ben Arous', taxId: null, createdAt: '2026-12-04T08:00:00.000Z' });
  });

  it.each([
    ['findAll', Permission.SUPPLIER_READ],
    ['findOne', Permission.SUPPLIER_READ],
    ['create', Permission.SUPPLIER_MANAGE],
    ['update', Permission.SUPPLIER_MANAGE],
    ['remove', Permission.SUPPLIER_MANAGE],
  ] as const)('guards %s with %s', (method, permission) => {
    const required = new Reflector().get<Permission[]>(PERMISSIONS_KEY, SupplierController.prototype[method]);
    expect(required).toEqual([permission]);
  });
});
