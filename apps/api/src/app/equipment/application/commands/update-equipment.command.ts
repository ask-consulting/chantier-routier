import { IUpdateEquipment } from '@chantia/shared';

export class UpdateEquipmentCommand {
  constructor(
    public readonly equipmentId: string,
    public readonly data: IUpdateEquipment,
    /**
     * `budget:manage` on every worksite: the dates its cost is counted from
     * move only with it. Required, no default: every caller decides.
     */
    public readonly mayManageMoney: boolean,
  ) {}
}
