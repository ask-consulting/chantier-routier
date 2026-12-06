import type { DeviceClient, DeviceSystem } from '../sessions/device';

/**
 * One of the person's live sessions — a device signed in, in any of their
 * companies (« Mes appareils »). No address, no token: the id alone, which
 * revokes it.
 */
export interface ISessionDevice {
  id: string;
  /** From a closed list; null shows as « Appareil inconnu ». */
  client: DeviceClient | null;
  system: DeviceSystem | null;
  /** The company the session is in now. */
  organizationName: string;
  /** The earliest row of the session still kept (rows go thirty days after they expire). */
  since: string;
  lastActiveAt: string;
  /** The session this request comes from. */
  current: boolean;
}
