import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { IPurchaseOrder, PurchaseOrderStatus } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { NewPurchaseOrder } from '../domain/purchase-order';
import {
  PurchaseOrderAlreadyCancelledException,
  UnknownOrderMaterialException,
  UnknownSupplierException,
} from '../domain/purchase-order.exceptions';
import { PURCHASE_ORDER_PORT, PurchaseOrderPort } from '../domain/purchase-order.port';
import {
  CancelPurchaseOrderCommand,
  GetPurchaseOrderQuery,
  GetPurchaseOrdersQuery,
  IssuePurchaseOrderCommand,
} from './purchase-order.messages';

/**
 * An order without its money: what a foreman sees — what was ordered, from
 * whom, how much — to receive it on site. Prices stay behind `budget:read`.
 */
export function withoutPrices(order: IPurchaseOrder): IPurchaseOrder {
  const { total: _total, ...rest } = order;
  return {
    ...rest,
    lines: order.lines.map(({ unitPrice: _price, lineTotal: _line, ...line }) => line),
  };
}

const shown = (order: IPurchaseOrder, withPrices: boolean): IPurchaseOrder =>
  withPrices ? order : withoutPrices(order);

@CommandHandler(IssuePurchaseOrderCommand)
export class IssuePurchaseOrderHandler implements ICommandHandler<IssuePurchaseOrderCommand> {
  constructor(@Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort) {}

  async execute(command: IssuePurchaseOrderCommand): Promise<IPurchaseOrder> {
    const { organizationId, worksiteId, userId, data, withPrices } = command;

    // Another company's supplier is not found either — the tenant filter saw to that.
    if (!(await this.orders.findSupplier(data.supplierId))) {
      throw new UnknownSupplierException();
    }
    const lines = await Promise.all(
      data.lines.map(async (line, index) => {
        const material = await this.orders.resolveMaterial(line.materialId);
        if (!material) {
          throw new UnknownOrderMaterialException(index);
        }
        return { material: material.ref, unit: material.unit, quantity: line.quantity, unitPrice: line.unitPrice };
      }),
    );

    const order = NewPurchaseOrder.create({
      id: randomUUID(),
      organizationId,
      worksiteId,
      supplierId: data.supplierId,
      orderedOn: data.orderedOn,
      expectedOn: data.expectedOn,
      notes: data.notes,
      createdById: userId,
      lines,
    });
    return shown(await this.orders.issue(order, NewPurchaseOrder.yearOf(new Date())), withPrices);
  }
}

/** Never a deletion: the order keeps its number, and says who cancelled it and why. */
@CommandHandler(CancelPurchaseOrderCommand)
export class CancelPurchaseOrderHandler implements ICommandHandler<CancelPurchaseOrderCommand> {
  constructor(@Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort) {}

  async execute({ id, userId, data, withPrices }: CancelPurchaseOrderCommand): Promise<IPurchaseOrder> {
    const order = await this.orders.findById(id);
    if (!order) {
      throw new ResourceNotFoundException('PurchaseOrder', id);
    }
    if (order.status === PurchaseOrderStatus.CANCELLED) {
      throw new PurchaseOrderAlreadyCancelledException();
    }
    const cancelled = await this.orders.cancel(id, { byId: userId, reason: data.reason.trim(), at: new Date() });
    if (!cancelled) {
      // Another cancellation got there between the read and the write.
      throw new PurchaseOrderAlreadyCancelledException();
    }
    return shown(cancelled, withPrices(cancelled.worksiteId));
  }
}

@QueryHandler(GetPurchaseOrdersQuery)
export class GetPurchaseOrdersHandler implements IQueryHandler<GetPurchaseOrdersQuery> {
  constructor(@Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort) {}

  async execute({ worksiteId, withPrices }: GetPurchaseOrdersQuery): Promise<IPurchaseOrder[]> {
    return (await this.orders.listForWorksite(worksiteId)).map((order) => shown(order, withPrices));
  }
}

@QueryHandler(GetPurchaseOrderQuery)
export class GetPurchaseOrderHandler implements IQueryHandler<GetPurchaseOrderQuery> {
  constructor(@Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort) {}

  async execute({ id, withPrices }: GetPurchaseOrderQuery): Promise<IPurchaseOrder> {
    const order = await this.orders.findById(id);
    if (!order) {
      throw new ResourceNotFoundException('PurchaseOrder', id);
    }
    return shown(order, withPrices(order.worksiteId));
  }
}
