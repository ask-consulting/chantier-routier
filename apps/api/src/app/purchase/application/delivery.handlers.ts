import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { IDelivery } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import { NewDelivery } from '../domain/delivery';
import { InvalidDeliveryException, NoDeliveryNoteException } from '../domain/delivery.exceptions';
import { DELIVERY_PORT, DeliveryPort } from '../domain/delivery.port';
import { PURCHASE_ORDER_PORT, PurchaseOrderPort } from '../domain/purchase-order.port';
import { GetDeliveriesQuery, GetDeliveryNoteQuery, RecordDeliveryCommand } from './delivery.messages';

/** What a delivery note's file may be: an image, or a PDF. */
export function isNoteType(contentType: string): boolean {
  return contentType.startsWith('image/') || contentType === 'application/pdf';
}

/**
 * What arrived, against the order it answers. The supplier is the order's —
 * a delivery cannot name another one — and the worksite too.
 */
@CommandHandler(RecordDeliveryCommand)
export class RecordDeliveryHandler implements ICommandHandler<RecordDeliveryCommand> {
  constructor(
    @Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort,
    @Inject(DELIVERY_PORT) private readonly deliveries: DeliveryPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  async execute({ organizationId, purchaseOrderId, userId, data }: RecordDeliveryCommand): Promise<IDelivery> {
    const order = await this.orders.findById(purchaseOrderId);
    if (!order) {
      throw new ResourceNotFoundException('PurchaseOrder', purchaseOrderId);
    }
    // The photo was sent to this worksite, as a delivery note — not a plan, not
    // another site's file.
    if (data.noteFileId) {
      const note = await this.files.findForWorksite(data.noteFileId, order.worksiteId, 'delivery_note');
      if (!note) {
        throw new InvalidDeliveryException('noteFileId', 'Not a delivery note sent to this worksite');
      }
      // A photo of the paper, or its scan: never a spreadsheet passed off as one.
      if (!isNoteType(note.contentType)) {
        throw new InvalidDeliveryException('noteFileId', 'A delivery note is a photo or a PDF');
      }
    }
    return this.deliveries.record(
      NewDelivery.create({
        id: randomUUID(),
        organizationId,
        order,
        deliveredOn: data.deliveredOn,
        noteNumber: data.noteNumber,
        noteFileId: data.noteFileId,
        notes: data.notes,
        receivedById: userId,
        lines: data.lines,
      }),
    );
  }
}

@QueryHandler(GetDeliveriesQuery)
export class GetDeliveriesHandler implements IQueryHandler<GetDeliveriesQuery> {
  constructor(@Inject(DELIVERY_PORT) private readonly deliveries: DeliveryPort) {}

  execute({ worksiteId }: GetDeliveriesQuery): Promise<IDelivery[]> {
    return this.deliveries.listForWorksite(worksiteId);
  }
}

@QueryHandler(GetDeliveryNoteQuery)
export class GetDeliveryNoteHandler implements IQueryHandler<GetDeliveryNoteQuery> {
  constructor(
    @Inject(DELIVERY_PORT) private readonly deliveries: DeliveryPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  async execute({ deliveryId }: GetDeliveryNoteQuery): Promise<{ url: string; expiresAt: string }> {
    const note = await this.deliveries.noteFileOf(deliveryId);
    const link = note?.fileId ? await this.files.signedLink(note.fileId, note.worksiteId, 'delivery_note') : null;
    if (!link) {
      throw new NoDeliveryNoteException();
    }
    return link;
  }
}
