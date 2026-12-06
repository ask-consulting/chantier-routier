/**
 * Whether a session still stands — declared here, by the guard that asks;
 * identity answers. A session stands while one of its refresh tokens is
 * neither revoked nor expired: any way it ends — a sign-out, « Mes appareils »,
 * a reuse caught, a password changed — ends its access tokens with it, with no
 * list of ended sessions to keep.
 */
export const SESSION_LIVENESS = Symbol('SessionLiveness');

export interface SessionLiveness {
  isLive(sessionId: string): Promise<boolean>;
}
