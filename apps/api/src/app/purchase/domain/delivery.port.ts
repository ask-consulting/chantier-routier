import { IDelivery } from '@chantia/shared';
import { NewDelivery } from './delivery';

/** Deliveries, scoped to the caller's company by the `deliveries` table (docs/09). */
export interface DeliveryPort {
  record(delivery: NewDelivery): Promise<IDelivery>;
  /** Newest first. */
  listForWorksite(worksiteId: string): Promise<IDelivery[]>;
}

export const DELIVERY_PORT = Symbol('DeliveryPort');
