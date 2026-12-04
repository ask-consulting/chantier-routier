import { IPurchaseOrder, PurchaseOrderStatus } from '@chantia/shared';
import { DeliveryOnCancelledOrderException, InvalidDeliveryException } from './delivery.exceptions';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A delivery about to be recorded against an order. Its rules live here: not
 * on a cancelled order, at least one line, each one a line *of this order*
 * and named once, with a quantity above zero. More than ordered is allowed —
 * it happens, and the receipt says so — but never a line from elsewhere.
 */
export class NewDelivery {
  private constructor(
    public readonly id: string,
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly purchaseOrderId: string,
    public readonly deliveredOn: string,
    public readonly noteNumber: string | null,
    public readonly noteFileId: string | null,
    public readonly notes: string | null,
    public readonly receivedById: string,
    public readonly lines: readonly { orderLineId: string; quantity: number }[],
  ) {}

  /** @throws DeliveryOnCancelledOrderException, InvalidDeliveryException */
  static create(props: {
    id: string;
    organizationId: string;
    order: IPurchaseOrder;
    deliveredOn: string;
    noteNumber?: string | null;
    noteFileId?: string | null;
    notes?: string | null;
    receivedById: string;
    lines: readonly { orderLineId: string; quantity: number }[];
  }): NewDelivery {
    const { order } = props;
    if (order.status === PurchaseOrderStatus.CANCELLED) {
      throw new DeliveryOnCancelledOrderException();
    }
    if (!DAY.test(props.deliveredOn) || Number.isNaN(Date.parse(`${props.deliveredOn}T00:00:00Z`))) {
      throw new InvalidDeliveryException('deliveredOn', 'Not a date');
    }
    if (props.lines.length === 0) {
      throw new InvalidDeliveryException('lines', 'A delivery brings at least one line');
    }
    const ofOrder = new Set(order.lines.map((line) => line.id));
    const seen = new Set<string>();
    props.lines.forEach((line, index) => {
      if (!ofOrder.has(line.orderLineId) || seen.has(line.orderLineId)) {
        throw new InvalidDeliveryException(`lines.${index}.orderLineId`, 'Not a line of this order, or named twice');
      }
      seen.add(line.orderLineId);
      if (!(line.quantity > 0)) {
        throw new InvalidDeliveryException(`lines.${index}.quantity`, 'A quantity above zero');
      }
    });
    return new NewDelivery(
      props.id,
      props.organizationId,
      order.worksiteId,
      order.id,
      props.deliveredOn,
      props.noteNumber?.trim() || null,
      props.noteFileId ?? null,
      props.notes?.trim() || null,
      props.receivedById,
      props.lines,
    );
  }
}
