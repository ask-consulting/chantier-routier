/**
 * « Mes appareils »: the person's sessions, read and ended by the person —
 * in every company they work for. A session is a chain of refresh tokens.
 */
export interface LiveSession {
  id: string;
  /** As the client sent it — never shown: only read through the closed list of `deviceOf`. */
  userAgent: string | null;
  organizationName: string;
  since: Date;
  lastActiveAt: Date;
}

export interface SessionsPort {
  liveSessionsOfPerson(accountId: string): Promise<LiveSession[]>;
  /** False when the person has no live session by that id — someone else's and an unknown one alike. */
  revokeSessionOfPerson(accountId: string, sessionId: string): Promise<boolean>;
  /** Every session of the person but `keep`. */
  revokeOtherSessionsOfPerson(accountId: string, keep: string): Promise<void>;
}

export const SESSIONS_PORT = Symbol('SessionsPort');
