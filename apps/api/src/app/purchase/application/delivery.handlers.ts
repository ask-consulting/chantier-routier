import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { IDelivery } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { NewDelivery } from '../domain/delivery';
import { DELIVERY_PORT, DeliveryPort } from '../domain/delivery.port';
import { PURCHASE_ORDER_PORT, PurchaseOrderPort } from '../domain/purchase-order.port';
import { GetDeliveriesQuery, RecordDeliveryCommand } from './delivery.messages';

/**
 * What arrived, against the order it answers. The supplier is the order's —
 * a delivery cannot name another one — and the worksite too.
 */
@CommandHandler(RecordDeliveryCommand)
export class RecordDeliveryHandler implements ICommandHandler<RecordDeliveryCommand> {
  constructor(
    @Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort,
    @Inject(DELIVERY_PORT) private readonly deliveries: DeliveryPort,
  ) {}

  async execute({ organizationId, purchaseOrderId, userId, data }: RecordDeliveryCommand): Promise<IDelivery> {
    const order = await this.orders.findById(purchaseOrderId);
    if (!order) {
      throw new ResourceNotFoundException('PurchaseOrder', purchaseOrderId);
    }
    return this.deliveries.record(
      NewDelivery.create({
        id: randomUUID(),
        organizationId,
        order,
        deliveredOn: data.deliveredOn,
        noteNumber: data.noteNumber,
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
