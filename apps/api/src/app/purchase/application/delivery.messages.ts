import { ICreateDelivery } from '@chantia/shared';

export class RecordDeliveryCommand {
  constructor(
    public readonly organizationId: string,
    public readonly purchaseOrderId: string,
    public readonly userId: string,
    public readonly data: ICreateDelivery,
  ) {}
}

export class GetDeliveriesQuery {
  constructor(public readonly worksiteId: string) {}
}
