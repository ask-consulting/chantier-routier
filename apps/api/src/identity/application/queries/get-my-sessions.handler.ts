import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { deviceOf, ISessionDevice } from '@chantia/shared';
import { SESSIONS_PORT, SessionsPort } from '../../domain/ports/sessions.port';
import { GetMySessionsQuery } from './get-my-sessions.query';

/**
 * « Mes appareils »: the person's live sessions, in every company, the most
 * recently active first — the device named only from the closed list.
 */
@QueryHandler(GetMySessionsQuery)
export class GetMySessionsHandler implements IQueryHandler<GetMySessionsQuery> {
  constructor(@Inject(SESSIONS_PORT) private readonly sessions: SessionsPort) {}

  async execute({ accountId, currentSessionId }: GetMySessionsQuery): Promise<ISessionDevice[]> {
    const live = await this.sessions.liveSessionsOfPerson(accountId);
    return live
      .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime())
      .map((session) => ({
        id: session.id,
        ...deviceOf(session.userAgent),
        organizationName: session.organizationName,
        since: session.since.toISOString(),
        lastActiveAt: session.lastActiveAt.toISOString(),
        current: session.id === currentSessionId,
      }));
  }
}
