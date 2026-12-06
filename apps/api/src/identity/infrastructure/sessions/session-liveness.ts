import { Injectable } from '@nestjs/common';
import { SessionLiveness } from '@shared/auth/session-liveness.port';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';

/** A session stands while one of its refresh tokens is neither revoked nor expired. */
@Injectable()
export class PrismaSessionLiveness implements SessionLiveness {
  constructor(private readonly prisma: IdentityPrismaService) {}

  async isLive(sessionId: string): Promise<boolean> {
    // Not an id at all: nothing stands under it (and Postgres is not asked to cast it).
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) {
      return false;
    }
    const row = await this.prisma.refreshToken.findFirst({
      where: { sessionId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return row !== null;
  }
}
