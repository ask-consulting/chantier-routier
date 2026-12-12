import type { SafetyTalkTopic } from '@chantia/shared';

/** A safety talk as stored: who led it by id, its participants by worker — named when read. */
export interface SafetyTalkRow {
  id: string;
  worksiteId: string;
  /** The site's day, `YYYY-MM-DD`. */
  heldOn: string;
  topicCode: SafetyTalkTopic | null;
  topicText: string | null;
  notes: string | null;
  ledById: string | null;
  createdAt: Date;
  participants: { workerId: string; name: string }[];
}

export interface NewSafetyTalk {
  organizationId: string;
  worksiteId: string;
  requestId: string;
  heldOn: string;
  topicCode: SafetyTalkTopic | null;
  topicText: string | null;
  notes: string | null;
  ledById: string;
  participants: string[];
  /** The signed sheet: a file of kind `hse_photo` sent by `ledById` to this worksite, attached nowhere yet. */
  photoFileId: string | null;
}

/** Where a page of the talks stopped: the order's three keys. */
export interface SafetyTalkKeys {
  heldOn: string;
  createdAt: Date;
  id: string;
}

/** The safety talks of the caller's company, scoped by the tenant filter. */
export interface SafetyTalkPort {
  /** The talk kept under this key, of any worksite of the company. */
  byRequestId(requestId: string): Promise<SafetyTalkRow | null>;
  /** Newest first — by day, then making, then id — after `before`, `take` at most; only those led by `ledById` when named. */
  page(worksiteId: string, options: { ledById?: string; before: SafetyTalkKeys | null; take: number }): Promise<SafetyTalkRow[]>;
  /**
   * Writes the talk with who attended, in one transaction: each assignment to
   * the worksite held under `FOR KEY SHARE` first, then the sheet's file.
   * Throws `SafetyTalkRefusedException` for one not there or a sheet refused,
   * `HseRequestIdTakenException` on the key's unique index.
   */
  create(talk: NewSafetyTalk): Promise<SafetyTalkRow>;
}

export const SAFETY_TALK_PORT = Symbol('SafetyTalkPort');
