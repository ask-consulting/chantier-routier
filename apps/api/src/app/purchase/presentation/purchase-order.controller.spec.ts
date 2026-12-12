import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Reflector } from '@nestjs/core';
import type { FastifyReply } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { IAccessGrant, IPurchaseOrder, MaterialUnit, Permission, PurchaseOrderStatus } from '@chantia/shared';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import {
  CancelPurchaseOrderHandler,
  GetPurchaseOrderHandler,
  GetPurchaseOrdersHandler,
  IssuePurchaseOrderHandler,
} from '../application/purchase-order.handlers';
import {
  CancelPurchaseOrderCommand,
  GetPurchaseOrderQuery,
  GetPurchaseOrdersQuery,
  IssuePurchaseOrderCommand,
} from '../application/purchase-order.messages';
import { PurchaseOrderPort } from '../domain/purchase-order.port';
import { PurchaseOrderController } from './purchase-order.controller';

/**
 * The controller wired to the real handlers over a fake port, so each route is
 * checked end to end for the one rule that matters most here: **a foreman sees
 * what was ordered, never what it cost** — on every route, the list, the
 * detail, an order he issues and one he cancels.
 */

const order = (status = PurchaseOrderStatus.ORDERED): IPurchaseOrder => ({
  id: 'po-1',
  worksiteId: 'ws-1',
  supplierId: 's-1',
  supplierName: 'Carrière Ben Arous',
  reference: 'BC-2026-0001',
  status,
  orderedOn: '2026-12-04',
  expectedOn: null,
  notes: null,
  cancelledAt: null,
  cancelReason: null,
  closedAt: null,
  closeReason: null,
  lines: [
    {
      id: 'l-1',
      materialId: 'gravel',
      labels: {},
      label: null,
      unit: MaterialUnit.TONNE,
      quantity: 12.5,
      unitPrice: 18333,
      lineTotal: 229163,
      receipt: { ordered: 12.5, delivered: 0, remaining: 12.5, status: 'pending' },
    },
  ],
  total: 229163,
  receiptStatus: 'pending',
});

const port: PurchaseOrderPort = {
  findSupplier: vi.fn(async () => ({ id: 's-1' })),
  resolveMaterial: vi.fn(async () => ({ ref: { catalogMaterialId: 'gravel' }, unit: MaterialUnit.TONNE })),
  issue: vi.fn(async () => order()),
  findById: vi.fn(async () => order()),
  findIssued: vi.fn(async () => null),
  listForWorksite: vi.fn(async () => [order()]),
  end: vi.fn(async () => order(PurchaseOrderStatus.CANCELLED)),
};

function controller(): PurchaseOrderController {
  const handlers = new Map<unknown, { execute: (message: never) => Promise<unknown> }>([
    [GetPurchaseOrdersQuery, new GetPurchaseOrdersHandler(port)],
    [GetPurchaseOrderQuery, new GetPurchaseOrderHandler(port)],
    [IssuePurchaseOrderCommand, new IssuePurchaseOrderHandler(port)],
    [CancelPurchaseOrderCommand, new CancelPurchaseOrderHandler(port)],
  ]);
  const bus = { execute: (message: object) => handlers.get(message.constructor)!.execute(message as never) };
  return new PurchaseOrderController(bus as unknown as QueryBus, bus as unknown as CommandBus);
}

const grant = (permissions: Permission[]): IAccessGrant => ({
  accesses: [{ permissions, allWorksites: false, worksiteIds: ['ws-1'] }],
});
const foreman = grant([Permission.PURCHASE_READ, Permission.PURCHASE_ORDER]);
const manager = grant([Permission.PURCHASE_READ, Permission.PURCHASE_ORDER, Permission.BUDGET_READ]);

const issue = { supplierId: 's-1', orderedOn: '2026-12-04', lines: [{ materialId: 'gravel', quantity: 12.5, unitPrice: 18333 }] };

const reply = { status: vi.fn() } as unknown as FastifyReply;

const routes = {
  list: (g: IAccessGrant) => controller().list(g, 'ws-1').then((orders) => orders[0]),
  findOne: (g: IAccessGrant) => controller().findOne(g, 'po-1'),
  issue: (g: IAccessGrant) => controller().issue('org-1', 'u-1', g, 'ws-1', issue, reply),
  cancel: (g: IAccessGrant) => controller().cancel('u-1', g, 'po-1', { reason: 'Doublon' }),
};

describe('PurchaseOrderController', () => {
  it.each(Object.keys(routes) as (keyof typeof routes)[])('%s: a foreman gets the quantities without any price', async (route) => {
    const shown = await routes[route](foreman);
    expect(shown).not.toHaveProperty('total');
    expect(shown.lines[0]).not.toHaveProperty('unitPrice');
    expect(shown.lines[0]).not.toHaveProperty('lineTotal');
    expect(shown.lines[0].quantity).toBe(12.5);
  });

  it.each(Object.keys(routes) as (keyof typeof routes)[])('%s: budget:read on the worksite shows the prices', async (route) => {
    const shown = await routes[route](manager);
    expect(shown.total).toBe(229163);
    expect(shown.lines[0]).toMatchObject({ unitPrice: 18333, lineTotal: 229163 });
  });

  it('withholds the prices when budget:read covers another worksite only', async () => {
    const elsewhere: IAccessGrant = {
      accesses: [
        { permissions: [Permission.PURCHASE_READ], allWorksites: false, worksiteIds: ['ws-1'] },
        { permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['ws-2'] },
      ],
    };
    expect(await routes.findOne(elsewhere)).not.toHaveProperty('total');
  });

  it.each([
    ['list', Permission.PURCHASE_READ, undefined],
    ['findOne', Permission.PURCHASE_READ, 'purchaseOrder'],
    ['issue', Permission.PURCHASE_ORDER, undefined],
    ['cancel', Permission.PURCHASE_ORDER, 'purchaseOrder'],
  ] as const)('guards %s with %s', (method, permission, resource) => {
    const reflector = new Reflector();
    const handler = PurchaseOrderController.prototype[method];
    expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual([permission]);
    expect(reflector.get(WORKSITE_OF_KEY, handler)?.resource).toBe(resource);
  });
});
