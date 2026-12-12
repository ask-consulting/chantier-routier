import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { IPurchaseOrder, PurchaseOrderStatus } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { keyedId } from '@shared/digest/keyed-id';
import { NewPurchaseOrder, sameOrder } from '../domain/purchase-order';
import {
  PurchaseOrderAlreadyCancelledException,
  PurchaseOrderClientIdTakenException,
  PurchaseOrderDeliveredException,
  PurchaseOrderNotDeliveredException,
  UnknownOrderMaterialException,
  UnknownSupplierException,
} from '../domain/purchase-order.exceptions';
import { PURCHASE_ORDER_PORT, PurchaseOrderPort } from '../domain/purchase-order.port';
import {
  CancelPurchaseOrderCommand,
  GetPurchaseOrderQuery,
  GetPurchaseOrdersQuery,
  IssuedOrderResult,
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

/**
 * Sent again under its client key — by a person, or by a browser whose
 * connection was cut — an order is given back, never issued twice. Elsewhere
 * the key has its own column; here it makes the order's id (`keyedId`), which
 * needs no change to the table: what was ordered never changes, so the order
 * itself is what a resend is compared with. Two sends at once: the primary
 * key lets one through, and the other's transaction takes its number back.
 */
@CommandHandler(IssuePurchaseOrderCommand)
export class IssuePurchaseOrderHandler implements ICommandHandler<IssuePurchaseOrderCommand> {
  constructor(@Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort) {}

  async execute(command: IssuePurchaseOrderCommand): Promise<IssuedOrderResult> {
    const { organizationId, worksiteId, userId, data, withPrices } = command;
    const id = data.clientId ? keyedId('purchase-order', organizationId, data.clientId) : null;
    // Before every rule: the supplier or a material may be gone since.
    const replay = id && (await this.replayOf(id, command));
    if (replay) {
      return replay;
    }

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
      id: id ?? randomUUID(),
      organizationId,
      worksiteId,
      supplierId: data.supplierId,
      orderedOn: data.orderedOn,
      expectedOn: data.expectedOn,
      notes: data.notes,
      createdById: userId,
      lines,
    });
    try {
      const issued = await this.orders.issue(order, NewPurchaseOrder.yearOf(new Date()));
      return { order: shown(issued, withPrices), replayed: false };
    } catch (error) {
      // Another send of the same key got there first, at the same instant.
      const raced = id && (await this.replayOf(id, command));
      if (raced) {
        return raced;
      }
      throw error;
    }
  }

  /** The order issued under this key; null: none. Another author's, worksite's or content: 409. */
  private async replayOf(id: string, { worksiteId, userId, data, withPrices }: IssuePurchaseOrderCommand): Promise<IssuedOrderResult | null> {
    const found = await this.orders.findIssued(id);
    if (!found) {
      return null;
    }
    if (found.createdById !== userId || found.order.worksiteId !== worksiteId || !sameOrder(found.order, data)) {
      throw new PurchaseOrderClientIdTakenException();
    }
    return { order: shown(found.order, withPrices), replayed: true };
  }
}

/**
 * Never a deletion: the order keeps its number, and says who ended it and why.
 * Cancelled while nothing came; closed once something did — the deliveries
 * stay on record, the rest is no longer expected.
 */
@CommandHandler(CancelPurchaseOrderCommand)
export class CancelPurchaseOrderHandler implements ICommandHandler<CancelPurchaseOrderCommand> {
  constructor(@Inject(PURCHASE_ORDER_PORT) private readonly orders: PurchaseOrderPort) {}

  async execute({ id, userId, data, withPrices, ending }: CancelPurchaseOrderCommand): Promise<IPurchaseOrder> {
    const order = await this.orders.findById(id);
    if (!order) {
      throw new ResourceNotFoundException('PurchaseOrder', id);
    }
    if (order.status !== PurchaseOrderStatus.ORDERED) {
      throw new PurchaseOrderAlreadyCancelledException();
    }
    const delivered = order.receiptStatus !== 'pending';
    if (ending === 'cancelled' && delivered) {
      throw new PurchaseOrderDeliveredException();
    }
    if (ending === 'closed' && !delivered) {
      throw new PurchaseOrderNotDeliveredException();
    }
    const ended = await this.orders.end(id, ending, { byId: userId, reason: data.reason.trim(), at: new Date() });
    if (!ended) {
      // Ended by someone else, or a first delivery came, between the read and the write.
      throw new PurchaseOrderAlreadyCancelledException();
    }
    return shown(ended, withPrices(ended.worksiteId));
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
