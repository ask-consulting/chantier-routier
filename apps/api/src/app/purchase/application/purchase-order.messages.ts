import { ICancelPurchaseOrder, ICreatePurchaseOrder, IPurchaseOrder } from '@chantia/shared';

/** The order issued, or the one already issued under the same client key. */
export interface IssuedOrderResult {
  order: IPurchaseOrder;
  replayed: boolean;
}

export class IssuePurchaseOrderCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly userId: string,
    public readonly data: ICreatePurchaseOrder,
    /** Whether the caller may see the prices of what they just ordered. */
    public readonly withPrices: boolean,
  ) {}
}

export class CancelPurchaseOrderCommand {
  constructor(
    public readonly id: string,
    public readonly userId: string,
    public readonly data: ICancelPurchaseOrder,
    /** Decided per worksite, once the order's worksite is known. */
    public readonly withPrices: (worksiteId: string) => boolean,
    /** Cancel one nothing came for; close one partly delivered. */
    public readonly ending: 'cancelled' | 'closed' = 'cancelled',
  ) {}
}

export class GetPurchaseOrdersQuery {
  constructor(
    public readonly worksiteId: string,
    public readonly withPrices: boolean,
  ) {}
}

export class GetPurchaseOrderQuery {
  constructor(
    public readonly id: string,
    /** Decided per worksite, so it is asked once the order's worksite is known. */
    public readonly withPrices: (worksiteId: string) => boolean,
  ) {}
}
