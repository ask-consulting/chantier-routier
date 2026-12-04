import { AcquisitionMethod, ICreateEquipment } from '@chantia/shared';

export class CreateEquipmentCommand {
  constructor(
    public readonly organizationId: string,
    /** The acquisition method settled: the route fills it when the payload left it out. */
    public readonly data: ICreateEquipment & { acquisitionMethod: AcquisitionMethod },
  ) {}
}
