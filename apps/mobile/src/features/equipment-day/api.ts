import type { ICreateEquipmentLog, IEquipmentDay, IEquipmentLog } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import type { DayMachine } from './model/log';

/** By account: what one account read is never shown to the next. */
export const equipmentDayKeys = {
  day: (accountId: string, worksiteId: string, date: string) => ['equipmentDay', accountId, worksiteId, date] as const,
};

/**
 * The machines assigned to the worksite that day, each with its meter's
 * neighbours and its log — taken field by field: anything more the API might
 * send goes no further.
 */
export async function fetchDay(worksiteId: string, date: string): Promise<DayMachine[]> {
  const day = (await apiClient.get<IEquipmentDay>(`/worksites/${encodeURIComponent(worksiteId)}/equipment-day`, { params: { date } })).data;
  return day.machines.map((machine) => ({
    equipmentId: machine.equipmentId,
    designation: machine.designation,
    fleetNumber: machine.fleetNumber,
    previousMeter: machine.previousMeter && { reading: machine.previousMeter.reading, on: machine.previousMeter.on },
    nextMeter: machine.nextMeter && { reading: machine.nextMeter.reading, on: machine.nextMeter.on },
    log: machine.log && {
      id: machine.log.id,
      meterReading: machine.log.meterReading,
      runningHours: machine.log.runningHours,
      breakdownHours: machine.log.breakdownHours,
      tankLiters: machine.log.tankLiters,
      stationLiters: machine.log.stationLiters,
      note: machine.log.note,
      updatedAt: machine.log.updatedAt,
    },
  }));
}

/** Logged under its `clientId`: 201 the first time, 200 when sent again — both done. */
export async function createLog(body: ICreateEquipmentLog, signal?: AbortSignal): Promise<IEquipmentLog> {
  return (await apiClient.post<IEquipmentLog>('/equipment-logs', body, { signal })).data;
}
