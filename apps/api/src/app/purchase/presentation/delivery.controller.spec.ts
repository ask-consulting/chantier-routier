import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { IPurchaseOrder, Permission, PurchaseOrderStatus } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import { GetDeliveriesHandler, GetDeliveryNoteHandler, RecordDeliveryHandler } from '../application/delivery.handlers';
import { GetDeliveriesQuery, GetDeliveryNoteQuery, RecordDeliveryCommand } from '../application/delivery.messages';
import { DeliveryClientIdTakenException, InvalidDeliveryException, NoDeliveryNoteException } from '../domain/delivery.exceptions';
import { FileStore } from '@src/app/files/domain/file.ports';
import { DeliveryPort } from '../domain/delivery.port';
import { PurchaseOrderPort } from '../domain/purchase-order.port';
import { DeliveryController } from './delivery.controller';
import { DeliveriesQueryDto } from './delivery.dto';

const order = { id: 'po-1', worksiteId: 'ws-1', status: PurchaseOrderStatus.ORDERED, lines: [{ id: 'l-1' }] } as unknown as IPurchaseOrder;

describe('RecordDeliveryHandler', () => {
  const deliveries: DeliveryPort = { record: vi.fn(async () => ({}) as never), listForWorksite: vi.fn(), noteFileOf: vi.fn(), findByClientId: vi.fn(async () => null) };
  const files = (found: boolean) =>
    ({
      findForWorksite: vi.fn(async (..._args: unknown[]) => (found ? { id: 'f-1' } : null)),
      signedLink: vi.fn(),
    }) as unknown as FileStore & { findForWorksite: ReturnType<typeof vi.fn> };
  const orders = (found: IPurchaseOrder | null) => ({ findById: vi.fn(async () => found) }) as unknown as PurchaseOrderPort;

  it('records against the order, by the caller', async () => {
    await new RecordDeliveryHandler(orders(order), deliveries, files(true)).execute(
      new RecordDeliveryCommand('org-1', 'po-1', 'u-1', { deliveredOn: '2026-12-05', lines: [{ orderLineId: 'l-1', quantity: 3 }] }),
    );
    expect(deliveries.record).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', worksiteId: 'ws-1', purchaseOrderId: 'po-1', receivedById: 'u-1' }),
    );
  });

  it('answers 404 for an unknown order — another company’s included', async () => {
    await expect(
      new RecordDeliveryHandler(orders(null), deliveries, files(true)).execute(
        new RecordDeliveryCommand('org-1', 'po-x', 'u-1', { deliveredOn: '2026-12-05', lines: [] }),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
  });
});

describe('the delivery note’s photo', () => {
  const deliveries = (note: { fileId: string | null; worksiteId: string } | null): DeliveryPort => ({
    record: vi.fn(async () => ({}) as never),
    listForWorksite: vi.fn(),
    noteFileOf: vi.fn(async () => note),
    findByClientId: vi.fn(async () => null),
  });

  it('must be a delivery note sent to the order’s worksite', async () => {
    const store = {
      findForWorksite: vi.fn(async (..._args: unknown[]) => null),
      signedLink: vi.fn(),
    } as unknown as FileStore & { findForWorksite: ReturnType<typeof vi.fn> };
    const orders = { findById: vi.fn(async () => order) } as unknown as PurchaseOrderPort;
    await expect(
      new RecordDeliveryHandler(orders, deliveries(null), store).execute(
        new RecordDeliveryCommand('org-1', 'po-1', 'u-1', {
          deliveredOn: '2026-12-05',
          noteFileId: 'a-plan',
          lines: [{ orderLineId: 'l-1', quantity: 1 }],
        }),
      ),
    ).rejects.toThrow(InvalidDeliveryException);
    expect(store.findForWorksite).toHaveBeenCalledWith('a-plan', 'ws-1', 'delivery_note');
  });

  it.each([
    ['a spreadsheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', false],
    ['a photo', 'image/jpeg', true],
    ['a scan', 'application/pdf', true],
  ])('takes %s as the note: %s', async (_, contentType, accepted) => {
    const store = {
      findForWorksite: vi.fn(async (..._args: unknown[]) => ({ id: 'f-1', contentType })),
      signedLink: vi.fn(),
    } as unknown as FileStore;
    const orders = { findById: vi.fn(async () => order) } as unknown as PurchaseOrderPort;
    const run = new RecordDeliveryHandler(orders, deliveries(null), store).execute(
      new RecordDeliveryCommand('org-1', 'po-1', 'u-1', {
        deliveredOn: '2026-12-05',
        noteFileId: 'f-1',
        lines: [{ orderLineId: 'l-1', quantity: 1 }],
      }),
    );
    if (accepted) {
      await expect(run).resolves.toBeDefined();
    } else {
      await expect(run).rejects.toThrow(InvalidDeliveryException);
    }
  });

  it('is served by a link signed for that worksite and that kind, or 404', async () => {
    const signedLink = vi.fn(async (..._args: unknown[]) => ({ url: 'https://signed', expiresAt: 'soon' }));
    const store = { findForWorksite: vi.fn(), signedLink } as unknown as FileStore;

    await expect(
      new GetDeliveryNoteHandler(deliveries({ fileId: 'f-1', worksiteId: 'ws-1' }), store).execute(new GetDeliveryNoteQuery('d-1')),
    ).resolves.toEqual({ url: 'https://signed', expiresAt: 'soon' });
    expect(signedLink).toHaveBeenCalledWith('f-1', 'ws-1', 'delivery_note');

    await expect(
      new GetDeliveryNoteHandler(deliveries({ fileId: null, worksiteId: 'ws-1' }), store).execute(new GetDeliveryNoteQuery('d-1')),
    ).rejects.toThrow(NoDeliveryNoteException);
    await expect(new GetDeliveryNoteHandler(deliveries(null), store).execute(new GetDeliveryNoteQuery('d-x'))).rejects.toThrow(
      NoDeliveryNoteException,
    );
  });
});

describe('DeliveryController', () => {
  it.each([
    ['list', Permission.PURCHASE_READ, undefined],
    ['note', Permission.PURCHASE_READ, 'delivery'],
    ['record', Permission.DELIVERY_RECORD, 'purchaseOrder'],
  ] as const)('guards %s with %s', (method, permission, resource) => {
    const reflector = new Reflector();
    const handler = DeliveryController.prototype[method];
    expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual([permission]);
    expect(reflector.get(WORKSITE_OF_KEY, handler)?.resource).toBe(resource);
  });
});

describe('a delivery sent again under its client key', () => {
  const KEY = '7b0c3f2e-1d4a-4c8e-9f6b-2a5d8e1c4b7a';
  const sent = { deliveredOn: '2026-12-05', noteNumber: ' BL 7 ', lines: [{ orderLineId: 'l-1', quantity: 3 }], clientId: KEY };
  const recorded = { purchaseOrderId: 'po-1', deliveredOn: '2026-12-05', noteNumber: 'BL 7', noteFileId: null, notes: null, lines: [{ orderLineId: 'l-1', quantity: 3 }] };
  const existing = { id: 'd-1' } as never;
  const store = { findForWorksite: vi.fn(), signedLink: vi.fn() } as unknown as FileStore;
  const orders = { findById: vi.fn(async () => order) } as unknown as PurchaseOrderPort;

  it('gives back the one recorded, without writing again', async () => {
    const deliveries: DeliveryPort = { record: vi.fn(), listForWorksite: vi.fn(), noteFileOf: vi.fn(), findByClientId: vi.fn(async () => ({ delivery: existing, recorded })) };
    await expect(new RecordDeliveryHandler(orders, deliveries, store).execute(new RecordDeliveryCommand('org-1', 'po-1', 'u-1', sent))).resolves.toEqual({
      delivery: existing,
      replayed: true,
    });
    expect(deliveries.record).not.toHaveBeenCalled();
  });

  it('refuses it with other content: 409', async () => {
    const deliveries: DeliveryPort = { record: vi.fn(), listForWorksite: vi.fn(), noteFileOf: vi.fn(), findByClientId: vi.fn(async () => ({ delivery: existing, recorded })) };
    await expect(
      new RecordDeliveryHandler(orders, deliveries, store).execute(new RecordDeliveryCommand('org-1', 'po-1', 'u-1', { ...sent, lines: [{ orderLineId: 'l-1', quantity: 4 }] })),
    ).rejects.toThrow(DeliveryClientIdTakenException);
  });

  it('finds the one another send of the same key recorded at the same instant', async () => {
    const findByClientId = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ delivery: existing, recorded });
    const deliveries: DeliveryPort = { record: vi.fn(async () => Promise.reject(new Error('unique'))), listForWorksite: vi.fn(), noteFileOf: vi.fn(), findByClientId };
    await expect(new RecordDeliveryHandler(orders, deliveries, store).execute(new RecordDeliveryCommand('org-1', 'po-1', 'u-1', sent))).resolves.toEqual({
      delivery: existing,
      replayed: true,
    });
  });

  it('answers 200 for a delivery given back, 201 (untouched) for one recorded', async () => {
    const reply = () => ({ status: vi.fn() });
    const controller = (replayed: boolean) =>
      new DeliveryController({} as never, { execute: vi.fn(async () => ({ delivery: existing, replayed })) } as never);
    const again = reply();
    await expect(controller(true).record('org-1', 'u-1', 'po-1', sent, again as never)).resolves.toBe(existing);
    expect(again.status).toHaveBeenCalledWith(200);
    const first = reply();
    await controller(false).record('org-1', 'u-1', 'po-1', sent, first as never);
    expect(first.status).not.toHaveBeenCalled();
  });
});

describe('the deliveries of a worksite, one order’s when named', () => {
  it('hands the order on to the list, and nothing when none is named', async () => {
    const listForWorksite = vi.fn(async () => []);
    const handler = new GetDeliveriesHandler({ record: vi.fn(), listForWorksite, noteFileOf: vi.fn(), findByClientId: vi.fn() } as DeliveryPort);
    await handler.execute(new GetDeliveriesQuery('ws-1', 'po-1'));
    expect(listForWorksite).toHaveBeenLastCalledWith('ws-1', 'po-1');
    await handler.execute(new GetDeliveriesQuery('ws-1'));
    expect(listForWorksite).toHaveBeenLastCalledWith('ws-1', undefined);
  });

  it('takes a UUID, lower-cased, or nothing — and refuses anything else', async () => {
    const read = (query: object) => plainToInstance(DeliveriesQueryDto, query);
    expect(await validate(read({}))).toEqual([]);
    const upper = read({ purchaseOrderId: 'A1B2C3D4-0000-4000-8000-000000000001' });
    expect(await validate(upper)).toEqual([]);
    expect(upper.purchaseOrderId).toBe('a1b2c3d4-0000-4000-8000-000000000001');
    expect(await validate(read({ purchaseOrderId: 'po-1' }))).toHaveLength(1);
  });
});
