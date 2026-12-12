import { Permission, tellApart, type IHseTeamMember, type ITellsApart } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchAttendanceDay } from '@/features/attendance/api';
import { siteDay } from '@/features/attendance/model/attendance';
import { readDay } from '@/features/attendance/offline/storage';
import { useAllows } from '@/features/session/use-permission';
import { NetworkError } from '@/shared/api/http-client';
import { fetchReportTeam } from './api';
import { useOnlyThisScope, type HseScope } from './rights';

export interface HseTeamMember extends ITellsApart {
  workerId: string;
  workerName: string;
  /** As the roll call says: `null` not marked yet. Read only — never written back. */
  present: boolean | null;
}

/** What tells two of the same name of a roll call apart, as the API does of its own lists: the day holds each one's trade. */
const apartOf = (entries: readonly { workerName: string; qualification: string | null }[]) => tellApart(entries.map(({ workerName, qualification }) => ({ name: workerName, qualification })));

const presentOf = (entries: readonly { workerId: string; workerName: string; qualification: string | null; present: boolean | null }[]): HseTeamMember[] => {
  const apart = apartOf(entries);
  return entries.map(({ workerId, workerName, present }, index) => ({ workerId, workerName, present, ...apart[index] }));
};

/**
 * Who was at a safety talk: the roll call of the day, by name only — a
 * report's victims come from `useReportTeam`, never from here. Read briefly — in memory, gone a minute after the screen — and
 * **never written to the phone** (no `keepDay`): the report needs the names,
 * not the day. Offline, the day the roll call already kept is read, never
 * written; no day kept, no team — and no accident from here, a near miss yes.
 * `allowed`: `hse:report` on that worksite — without it, nothing is asked,
 * even on a deep link. The roll call is read under `timesheet:read` too, as
 * the API asks it (`GET …/attendance/:date`): without it, nothing is asked
 * either, and the screen says why (`useReadsRollCall`).
 */
export function useHseTeam(accountId: string, worksiteId: string | null, date: string, allowed: boolean) {
  const scope = useTeamScope(worksiteId, allowed);
  const team = useQuery({
    queryKey: ['hse', accountId, 'team', worksiteId, date, scope],
    queryFn: async (): Promise<HseTeamMember[]> => {
      try {
        return presentOf((await fetchAttendanceDay(worksiteId!, date)).entries);
      } catch (error) {
        const kept = error instanceof NetworkError ? await readDay(accountId, worksiteId!, date) : null;
        if (!kept) {
          throw error;
        }
        return presentOf(kept.value.entries);
      }
    },
    enabled: scope === 'own-named' && Boolean(accountId),
    networkMode: 'always',
    gcTime: 60_000,
  });
  useOnlyThisScope(['hse', accountId, 'team'], scope, team.failureReason);
  return team;
}

/** Offline, and no roll call kept to read — or none this account may read: no names, said so. */
export class TeamOffline extends Error {}

/**
 * Who may have been hurt, for a report: `GET …/hse-events/team`, under
 * `hse:report` alone — the workers assigned to the worksite, by name. Read
 * briefly, in memory — gone a minute after the screen — and **never written
 * to the phone**. Asked with the site's today, whatever the day chosen: the
 * date only bounds the asking, the API answers who is assigned now (docs/36
 * §5.8, #680). Offline, the chosen day the roll call
 * already kept is read, never written — only with `timesheet:read` there,
 * the right that kept it; else `TeamOffline`: no accident from here, a near
 * miss yes. `allowed`: `hse:report` on that worksite — without it, nothing
 * is asked, even on a deep link.
 */
export function useReportTeam(accountId: string, worksiteId: string | null, date: string, allowed: boolean) {
  const scope = useTeamScope(worksiteId, allowed);
  const team = useQuery({
    // The chosen day is in the key for the offline fallback, which reads that day's roll call; online, another day reads the same list again.
    queryKey: ['hse', accountId, 'report-team', worksiteId, date, scope],
    queryFn: async ({ signal }): Promise<IHseTeamMember[]> => {
      try {
        return await fetchReportTeam(worksiteId!, siteDay(), signal);
      } catch (error) {
        if (!(error instanceof NetworkError)) {
          throw error;
        }
        const kept = scope === 'own-named' ? await readDay(accountId, worksiteId!, date) : null;
        if (!kept) {
          throw new TeamOffline();
        }
        const apart = apartOf(kept.value.entries);
        return kept.value.entries.map(({ workerId, workerName }, index) => ({ workerId, name: workerName, ...apart[index] }));
      }
    },
    enabled: scope !== null && Boolean(accountId),
    networkMode: 'always',
    gcTime: 60_000,
  });
  // Every worksite's: with the right gone, the screen may have none chosen any more.
  useOnlyThisScope(['hse', accountId, 'report-team'], scope, team.failureReason);
  return team;
}

/** Under which rights a team's names are read: none, `hse:report` alone, or the roll call's too. Another, and the names read before leave the memory. */
function useTeamScope(worksiteId: string | null, allowed: boolean): HseScope | null {
  const readsRollCall = useReadsRollCall(worksiteId);
  return !allowed || worksiteId === null ? null : readsRollCall ? 'own-named' : 'own';
}

/** `timesheet:read` on the worksite: the team comes from its roll call. */
export function useReadsRollCall(worksiteId: string | null): boolean {
  const allows = useAllows();
  return worksiteId !== null && allows(Permission.TIMESHEET_READ, worksiteId);
}
