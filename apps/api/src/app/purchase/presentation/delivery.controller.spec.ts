import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { IPurchaseOrder, Permission, PurchaseOrderStatus } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import { RecordDeliveryHandler } from '../application/delivery.handlers';
import { RecordDeliveryCommand } from '../application/delivery.messages';
import { DeliveryPort } from '../domain/delivery.port';
import { PurchaseOrderPort } from '../domain/purchase-order.port';
import { DeliveryController } from './delivery.controller';

const order = { id: 'po-1', worksiteId: 'ws-1', status: PurchaseOrderStatus.ORDERED, lines: [{ id: 'l-1' }] } as unknown as IPurchaseOrder;

describe('RecordDeliveryHandler', () => {
  const deliveries: DeliveryPort = { record: vi.fn(async () => ({}) as never), listForWorksite: vi.fn() };
  const orders = (found: IPurchaseOrder | null) => ({ findById: vi.fn(async () => found) }) as unknown as PurchaseOrderPort;

  it('records against the order, by the caller', async () => {
    await new RecordDeliveryHandler(orders(order), deliveries).execute(
      new RecordDeliveryCommand('org-1', 'po-1', 'u-1', { deliveredOn: '2026-12-05', lines: [{ orderLineId: 'l-1', quantity: 3 }] }),
    );
    expect(deliveries.record).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', worksiteId: 'ws-1', purchaseOrderId: 'po-1', receivedById: 'u-1' }),
    );
  });

  it('answers 404 for an unknown order — another company’s included', async () => {
    await expect(
      new RecordDeliveryHandler(orders(null), deliveries).execute(
        new RecordDeliveryCommand('org-1', 'po-x', 'u-1', { deliveredOn: '2026-12-05', lines: [] }),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
  });
});

describe('DeliveryController', () => {
  it.each([
    ['list', Permission.PURCHASE_READ, undefined],
    ['record', Permission.DELIVERY_RECORD, 'purchaseOrder'],
  ] as const)('guards %s with %s', (method, permission, resource) => {
    const reflector = new Reflector();
    const handler = DeliveryController.prototype[method];
    expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual([permission]);
    expect(reflector.get(WORKSITE_OF_KEY, handler)?.resource).toBe(resource);
  });
});
