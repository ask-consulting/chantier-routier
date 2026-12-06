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
    public readonly clientId: string | null,
  ) {}

  /** Tomorrow, `YYYY-MM-DD`, on the company's clock. */
  static latestDay(now: Date, timeZone = 'Africa/Tunis'): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now.getTime() + 24 * 3600 * 1000));
  }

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
    clientId?: string | null;
    now?: Date;
  }): NewDelivery {
    const { order } = props;
    if (order.status !== PurchaseOrderStatus.ORDERED) {
      throw new DeliveryOnCancelledOrderException();
    }
    if (!DAY.test(props.deliveredOn) || Number.isNaN(Date.parse(`${props.deliveredOn}T00:00:00Z`))) {
      throw new InvalidDeliveryException('deliveredOn', 'Not a date');
    }
    // A day of slack, on Tunis time: a note dated tomorrow happens, next week does not.
    if (props.deliveredOn > NewDelivery.latestDay(props.now ?? new Date())) {
      throw new InvalidDeliveryException('deliveredOn', 'Not in the future');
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
      props.clientId ?? null,
    );
  }
}

/** A delivery as a retry is compared: recorded, or asked — the note's number and notes trimmed as they are stored. */
export interface RecordedDelivery {
  purchaseOrderId: string;
  deliveredOn: string;
  noteNumber: string | null;
  noteFileId: string | null;
  notes: string | null;
  lines: readonly { orderLineId: string; quantity: number }[];
}

const linesKey = (lines: readonly { orderLineId: string; quantity: number }[]) =>
  [...lines]
    .map((line) => `${line.orderLineId}=${line.quantity}`)
    .sort()
    .join(';');

/**
 * Whether a delivery sent again under the same client key says the same as
 * the one recorded: the order, the day, the note's number and photo, the
 * notes, and the lines in any order. Anything else is another delivery under
 * a key already taken.
 */
export function sameDelivery(recorded: RecordedDelivery, asked: RecordedDelivery): boolean {
  return (
    recorded.purchaseOrderId === asked.purchaseOrderId &&
    recorded.deliveredOn === asked.deliveredOn &&
    recorded.noteNumber === asked.noteNumber &&
    recorded.noteFileId === asked.noteFileId &&
    recorded.notes === asked.notes &&
    linesKey(recorded.lines) === linesKey(asked.lines)
  );
}

/** What a request asks, in the form a recorded delivery is compared with. */
export function askedDelivery(
  purchaseOrderId: string,
  data: {
    deliveredOn: string;
    noteNumber?: string | null;
    noteFileId?: string | null;
    notes?: string | null;
    lines: readonly { orderLineId: string; quantity: number }[];
  },
): RecordedDelivery {
  return {
    purchaseOrderId,
    deliveredOn: data.deliveredOn,
    noteNumber: data.noteNumber?.trim() || null,
    noteFileId: data.noteFileId ?? null,
    notes: data.notes?.trim() || null,
    lines: data.lines,
  };
}
