import { HSE_ERRORS, HSE_LIMITS, isSafetyTalkTopic, siteToday, talkDateInRange, tellApart, type IAttendanceEntry, type ICreateSafetyTalk, type ISafetyTalk, type ITellsApart, type SafetyTalkTopic } from '@chantia/shared';

/** A worker the talk may name: the day's roll call — `present` ticks them at the start, never more. */
export interface TalkTeamMember extends ITellsApart {
  workerId: string;
  name: string;
  /** `true`: marked present that day; `false` or `null`: on the worksite, not marked present. */
  present: boolean | null;
}

/** The day's roll call as the talk's team: the trade said of two of the same name only, as the other pickers do. */
export function talkMembers(entries: readonly Pick<IAttendanceEntry, 'workerId' | 'workerName' | 'qualification' | 'present'>[]): TalkTeamMember[] {
  const apart = tellApart(entries.map(({ workerName, qualification }) => ({ name: workerName, qualification })));
  return entries.map(({ workerId, workerName, present }, index) => ({ workerId, name: workerName, present, ...apart[index] }));
}

/** The talk as typed: the topic's code, `other` with a text of one's own, or nothing chosen yet. */
export interface TalkDraft {
  date: string;
  topic: SafetyTalkTopic | 'other' | null;
  ownTopic: string;
  /** Ticked or unticked by hand; the rest follow the roll call (`present`). */
  changed: Readonly<Record<string, boolean>>;
  notes: string;
}

export type TalkProblem = { field: 'date' | 'topic' | 'participants' | 'notes'; key: string };

const DAY_MS = 86_400_000;

/**
 * The days a talk may be held on, newest first: the site's today and the
 * `talkDaysMax` before it — what `talkDateInRange` takes, no more, no less.
 */
export function talkDays(now: Date): string[] {
  const today = siteToday(now);
  const noon = Date.parse(`${today}T12:00:00Z`);
  return Array.from({ length: HSE_LIMITS.talkDaysMax + 1 }, (_, back) => new Date(noon - back * DAY_MS).toISOString().slice(0, 10));
}

export const emptyTalk = (date: string): TalkDraft => ({ date, topic: null, ownTopic: '', changed: {}, notes: '' });

/** Whether a worker is ticked: as changed by hand, else as the roll call says. */
export const ticked = (draft: TalkDraft, member: TalkTeamMember): boolean => draft.changed[member.workerId] ?? member.present === true;

/** Who is ticked, in the team's order, each once. */
export const participantsOf = (draft: TalkDraft, team: readonly TalkTeamMember[]): string[] => [
  ...new Set(team.filter((member) => ticked(draft, member)).map((member) => member.workerId)),
];

/** What the API would refuse, said before sending. */
export function talkProblems(draft: TalkDraft, team: readonly TalkTeamMember[], now: Date): TalkProblem[] {
  const problems: TalkProblem[] = [];
  if (!talkDateInRange(draft.date, siteToday(now))) {
    problems.push({ field: 'date', key: 'talkDateOutOfRange' });
  }
  const own = draft.ownTopic.trim();
  if (draft.topic === null || (draft.topic === 'other' && own === '')) {
    problems.push({ field: 'topic', key: 'talkTopicRequired' });
  } else if (draft.topic === 'other' && own.length > HSE_LIMITS.talkTopicTextMax) {
    problems.push({ field: 'topic', key: 'tooLong' });
  }
  const count = participantsOf(draft, team).length;
  if (count === 0 || count > HSE_LIMITS.talkParticipantsMax) {
    problems.push({ field: 'participants', key: 'talkParticipants' });
  }
  if (draft.notes.trim().length > HSE_LIMITS.talkNotesMax) {
    problems.push({ field: 'notes', key: 'tooLong' });
  }
  return problems;
}

/** The body sent: the topic's code, or the text of one's own trimmed — never both; notes `null` when empty. */
export function talkBody(draft: TalkDraft, team: readonly TalkTeamMember[], requestId: string): ICreateSafetyTalk {
  const notes = draft.notes.trim();
  return {
    requestId,
    date: draft.date,
    topic: draft.topic === 'other' || draft.topic === null ? { text: draft.ownTopic.trim() } : { code: draft.topic },
    participants: participantsOf(draft, team),
    notes: notes === '' ? null : notes,
  };
}

/**
 * How a talk's topic is said: its code's words, its own text, `anonymised`
 * once the text is emptied — or `unknown` for a code this screen does not
 * know yet (a newer API): skipped, never a raw code.
 */
export type TalkTopicShown = { kind: 'code'; code: SafetyTalkTopic } | { kind: 'text'; text: string } | { kind: 'anonymised' } | { kind: 'unknown' };

export function topicShown(topic: ISafetyTalk['topic']): TalkTopicShown {
  if (topic === null) {
    return { kind: 'anonymised' };
  }
  if ('code' in topic) {
    return isSafetyTalkTopic(topic.code) ? { kind: 'code', code: topic.code } : { kind: 'unknown' };
  }
  return { kind: 'text', text: topic.text };
}

const TALK_CODE_KEYS: Readonly<Record<string, string>> = {
  [HSE_ERRORS.talkDateOutOfRange]: 'talkDateOutOfRange',
  [HSE_ERRORS.participantNotOnWorksite]: 'participantNotOnWorksite',
  [HSE_ERRORS.requestIdTaken]: 'requestIdTaken',
};

/** A refusal's words under `hse.talk.errors`: a code this screen does not know is said `invalid`, never shown raw. */
export const talkErrorKey = (code: string): string => TALK_CODE_KEYS[code] ?? 'invalid';
