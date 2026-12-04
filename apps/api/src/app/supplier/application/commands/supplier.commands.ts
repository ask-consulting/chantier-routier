import { ICreateSupplier, IUpdateSupplier } from '@chantia/shared';

export class CreateSupplierCommand {
  constructor(
    public readonly organizationId: string,
    public readonly data: ICreateSupplier,
  ) {}
}

export class UpdateSupplierCommand {
  constructor(
    public readonly supplierId: string,
    public readonly data: IUpdateSupplier,
  ) {}
}

export class DeleteSupplierCommand {
  constructor(public readonly supplierId: string) {}
}
