import { ICreatePurchaseOrder, IPurchaseOrder, MaterialUnit, purchaseLineTotal } from '@chantia/shared';
import { InvalidPurchaseOrderException } from './purchase-order.exceptions';

/**
 * Whether a request under a key already used asks for the order issued then.
 * Compared with the order itself: what was ordered is frozen, only its end
 * (cancelled, closed) is written later.
 */
export function sameOrder(issued: IPurchaseOrder, asked: ICreatePurchaseOrder): boolean {
  return (
    issued.supplierId === asked.supplierId &&
    issued.orderedOn === asked.orderedOn &&
    issued.expectedOn === (asked.expectedOn ?? null) &&
    issued.notes === (asked.notes?.trim() || null) &&
    issued.lines.length === asked.lines.length &&
    issued.lines.every((line, index) => {
      const other = asked.lines[index]!;
      return line.materialId === other.materialId && line.quantity === other.quantity && line.unitPrice === other.unitPrice;
    })
  );
}

/** A catalog material, or one of the company's own — exactly one of the two. */
export type MaterialRef = { catalogMaterialId: string } | { materialId: string };

export interface NewOrderLine {
  material: MaterialRef;
  /** Frozen from the material when the order is issued. */
  unit: MaterialUnit;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

/** A `YYYY-MM-DD` that is a real day. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function isDay(value: string): boolean {
  return DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/**
 * A purchase order about to be issued. Its rules live here so that no write
 * path skips them: at least one line, a quantity above zero and a price not
 * below it, a delivery date not before the order date, and each line's total
 * rounded once — the stored amount the order will always show.
 *
 * The number is not here: it is given by the database, inside the transaction
 * that writes the order.
 */
export class NewPurchaseOrder {
  private constructor(
    public readonly id: string,
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly supplierId: string,
    public readonly orderedOn: string,
    public readonly expectedOn: string | null,
    public readonly notes: string | null,
    public readonly createdById: string,
    public readonly lines: readonly NewOrderLine[],
  ) {}

  /** @throws InvalidPurchaseOrderException */
  static create(props: {
    id: string;
    organizationId: string;
    worksiteId: string;
    supplierId: string;
    orderedOn: string;
    expectedOn?: string | null;
    notes?: string | null;
    createdById: string;
    lines: readonly { material: MaterialRef; unit: MaterialUnit; quantity: number; unitPrice: number }[];
  }): NewPurchaseOrder {
    if (!isDay(props.orderedOn)) {
      throw new InvalidPurchaseOrderException('orderedOn', 'Not a date');
    }
    const expectedOn = props.expectedOn ?? null;
    if (expectedOn !== null && (!isDay(expectedOn) || expectedOn < props.orderedOn)) {
      throw new InvalidPurchaseOrderException('expectedOn', 'Expected before it was ordered');
    }
    if (props.lines.length === 0) {
      throw new InvalidPurchaseOrderException('lines', 'An order needs at least one line');
    }
    const lines = props.lines.map((line, index) => {
      if (!(line.quantity > 0)) {
        throw new InvalidPurchaseOrderException(`lines.${index}.quantity`, 'A quantity above zero');
      }
      if (!Number.isInteger(line.unitPrice) || line.unitPrice < 0) {
        throw new InvalidPurchaseOrderException(`lines.${index}.unitPrice`, 'A price in whole smallest units, not below zero');
      }
      return { ...line, lineTotal: purchaseLineTotal(line.quantity, line.unitPrice) };
    });
    const notes = props.notes?.trim() || null;
    return new NewPurchaseOrder(
      props.id,
      props.organizationId,
      props.worksiteId,
      props.supplierId,
      props.orderedOn,
      expectedOn,
      notes,
      props.createdById,
      lines,
    );
  }

  /**
   * The year its number is counted in — the year it is issued, on the
   * company's clock: an order sent at 00:30 on 1 January in Tunis is of the
   * new year, though it is still 31 December in UTC.
   */
  static yearOf(at: Date, timeZone = 'Africa/Tunis'): number {
    return Number(new Intl.DateTimeFormat('en', { timeZone, year: 'numeric' }).format(at));
  }
}
