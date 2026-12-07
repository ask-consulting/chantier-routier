import { IDelivery } from '@chantia/shared';
import { NewDelivery, RecordedDelivery } from './delivery';

/** Deliveries, scoped to the caller's company by the `deliveries` table (docs/09). */
export interface DeliveryPort {
  record(delivery: NewDelivery): Promise<IDelivery>;
  /** The delivery recorded under this client key, in the caller's company only. */
  findByClientId(clientId: string): Promise<{ delivery: IDelivery; recorded: RecordedDelivery } | null>;
  /** The note's photo, if the delivery has one. */
  noteFileOf(deliveryId: string): Promise<{ fileId: string | null; worksiteId: string } | null>;
  /** Newest first. */
  /** Latest first; one order's only when named — still within the worksite. */
  listForWorksite(worksiteId: string, purchaseOrderId?: string): Promise<IDelivery[]>;
}

export const DELIVERY_PORT = Symbol('DeliveryPort');
