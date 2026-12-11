import { Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchAttendanceDay } from '@/features/attendance/api';
import { readDay } from '@/features/attendance/offline/storage';
import { useAllows } from '@/features/session/use-permission';
import { NetworkError } from '@/shared/api/http-client';

export interface HseTeamMember {
  workerId: string;
  workerName: string;
  /** As the roll call says: `null` not marked yet. Read only — never written back. */
  present: boolean | null;
}

/**
 * Who may have been hurt: the roll call of the day the report names, by name
 * only. Read briefly — in memory, gone a minute after the screen — and
 * **never written to the phone** (no `keepDay`): the report needs the names,
 * not the day. Offline, the day the roll call already kept is read, never
 * written; no day kept, no team — and no accident from here, a near miss yes.
 * `allowed`: `hse:report` on that worksite — without it, nothing is asked,
 * even on a deep link. The roll call is read under `timesheet:read` too, as
 * the API asks it (`GET …/attendance/:date`): without it, nothing is asked
 * either, and the screen says why (`useReadsRollCall`).
 */
export function useHseTeam(accountId: string, worksiteId: string | null, date: string, allowed: boolean) {
  const readsRollCall = useReadsRollCall(worksiteId);
  return useQuery({
    queryKey: ['hse', accountId, 'team', worksiteId, date],
    queryFn: async (): Promise<HseTeamMember[]> => {
      try {
        const day = await fetchAttendanceDay(worksiteId!, date);
        return day.entries.map(({ workerId, workerName, present }) => ({ workerId, workerName, present }));
      } catch (error) {
        const kept = error instanceof NetworkError ? await readDay(accountId, worksiteId!, date) : null;
        if (!kept) {
          throw error;
        }
        return kept.value.entries.map(({ workerId, workerName, present }) => ({ workerId, workerName, present }));
      }
    },
    enabled: allowed && readsRollCall && Boolean(accountId) && worksiteId !== null,
    networkMode: 'always',
    gcTime: 60_000,
  });
}

/** `timesheet:read` on the worksite: the team comes from its roll call. */
export function useReadsRollCall(worksiteId: string | null): boolean {
  const allows = useAllows();
  return worksiteId !== null && allows(Permission.TIMESHEET_READ, worksiteId);
}
