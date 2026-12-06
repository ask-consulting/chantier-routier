import { ApiProperty } from '@nestjs/swagger';
import { DEVICE_CLIENTS, DEVICE_SYSTEMS, DeviceClient, DeviceSystem, ISessionDevice } from '@chantia/shared';

/** One of the person's live sessions (« Mes appareils »): no address, no token. */
export class SessionDeviceDto implements ISessionDevice {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: DEVICE_CLIENTS, nullable: true, description: 'From a closed list; null: unknown device' })
  client!: DeviceClient | null;

  @ApiProperty({ enum: DEVICE_SYSTEMS, nullable: true })
  system!: DeviceSystem | null;

  @ApiProperty()
  organizationName!: string;

  @ApiProperty({ format: 'date-time' })
  since!: string;

  @ApiProperty({ format: 'date-time' })
  lastActiveAt!: string;

  @ApiProperty({ description: 'The session this request comes from' })
  current!: boolean;
}
