import { Injectable } from '@nestjs/common';
import { LiveSession, SessionsPort } from '../../domain/ports/sessions.port';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';

/** The person's sessions, through the identity service's person-level SQL (docs/09, the exceptions). */
@Injectable()
export class SessionsRepository implements SessionsPort {
  constructor(private readonly prisma: IdentityPrismaService) {}

  liveSessionsOfPerson(accountId: string): Promise<LiveSession[]> {
    return this.prisma.liveSessionsOfPerson(accountId);
  }

  revokeSessionOfPerson(accountId: string, sessionId: string): Promise<boolean> {
    return this.prisma.revokeSessionOfPerson(accountId, sessionId);
  }

  revokeOtherSessionsOfPerson(accountId: string, keep: string): Promise<void> {
    return this.prisma.revokeOtherSessionsOfPerson(accountId, keep);
  }
}
