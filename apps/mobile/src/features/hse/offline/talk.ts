import { HSE_LIMITS, isSafetyTalkTopic, type ICreateSafetyTalk, type SafetyTalkTopic } from '@chantia/shared';

/**
 * A safety talk held on site (docs/36 §3), kept on the phone until the API
 * has it, in the reports' queue and under its rules. Who took part, by worker
 * id only — never a name: the screen reads the names in the chosen day's
 * roll call, and writes nothing of it. No photo of the signed sheet yet.
 */
export interface QueuedTalk {
  /** Its `requestId`, as a report's. */
  key: string;
  worksiteId: string;
  /** Tells it from a report in the queue. */
  talk: true;
  /** The site's day. */
  date: string;
  topic: { code: SafetyTalkTopic } | { text: string };
  /** 1 to `talkParticipantsMax` worker ids, each once. */
  participants: string[];
  notes?: string;
  queuedAt: number;
  attempts: number;
  nextTryAt: number;
  refused?: string;
  answerLost?: true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value: unknown) => typeof value === 'string' && UUID.test(value);
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const FIELDS = new Set(['key', 'worksiteId', 'talk', 'date', 'topic', 'participants', 'notes', 'queuedAt', 'attempts', 'nextTryAt', 'refused', 'answerLost']);

function isTopic(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const topic = value as Record<string, unknown>;
  const keys = Object.keys(topic);
  return keys.length === 1 && (keys[0] === 'code' ? isSafetyTalkTopic(topic.code) : keys[0] === 'text' && text(topic.text, HSE_LIMITS.talkTopicTextMax));
}

/** Whether a value read from the phone is a talk as this app writes it. `refused`: the keys the queue knows. */
export function isQueuedTalk(value: unknown, refused: ReadonlySet<unknown>): value is QueuedTalk {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const talk = value as Record<string, unknown>;
  const participants = talk.participants;
  return (
    Object.keys(talk).every((field) => FIELDS.has(field)) &&
    talk.talk === true &&
    id(talk.key) &&
    id(talk.worksiteId) &&
    typeof talk.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(talk.date) &&
    isTopic(talk.topic) &&
    Array.isArray(participants) &&
    participants.length > 0 &&
    participants.length <= HSE_LIMITS.talkParticipantsMax &&
    participants.every(id) &&
    new Set(participants).size === participants.length &&
    (talk.notes === undefined || text(talk.notes, HSE_LIMITS.talkNotesMax)) &&
    count(talk.queuedAt) &&
    count(talk.attempts) &&
    count(talk.nextTryAt) &&
    (talk.refused === undefined || refused.has(talk.refused)) &&
    (talk.answerLost === undefined || talk.answerLost === true)
  );
}

export function talkBody(talk: QueuedTalk): ICreateSafetyTalk {
  return {
    requestId: talk.key,
    date: talk.date,
    topic: { ...talk.topic },
    participants: [...talk.participants],
    ...(talk.notes === undefined ? {} : { notes: talk.notes }),
  };
}
