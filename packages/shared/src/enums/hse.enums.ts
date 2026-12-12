/**
 * Safety on the worksite (docs/36): accidents, near misses, safety talks.
 * Codes kept by the API under a `CHECK` (`kind`, `severity`, the talk's
 * topic): one added here calls a migration (docs/36 §7).
 */
export enum HseEventKind {
  ACCIDENT = 'accident',
  /** Nobody was hurt: no victim, no severity — as simple to report as an accident. */
  NEAR_MISS = 'near_miss',
}

/**
 * How serious an accident was, in four levels — never the injury, the part of
 * the body or a diagnosis: those are health data the app does not need (docs/36 §2).
 */
export enum HseSeverity {
  /** Cared for on the site. */
  FIRST_AID = 'first_aid',
  /** Seen by a doctor, no time off work. */
  MEDICAL = 'medical',
  /** Time off work. */
  LOST_TIME = 'lost_time',
  /** Taken to hospital, or worse. */
  SERIOUS = 'serious',
}

/** The topics a safety talk is offered (docs/36 §3.1): a code, not a table — the list grows with a migration of the `CHECK` only. */
export const SAFETY_TALK_TOPICS = ['traffic', 'machines', 'trenches', 'heat', 'ppe', 'lifting', 'products', 'housekeeping'] as const;
export type SafetyTalkTopic = (typeof SAFETY_TALK_TOPICS)[number];

export const isSafetyTalkTopic = (value: unknown): value is SafetyTalkTopic => typeof value === 'string' && (SAFETY_TALK_TOPICS as readonly string[]).includes(value);

/** Worked out, never kept (`hseEventState`): `open` while an action is not done — or while an accident has none and is not closed with why. */
export type HseEventState = 'open' | 'closed';
