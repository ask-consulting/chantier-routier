import { Injectable, Logger } from '@nestjs/common';
import { RefreshToken } from '../../domain/entities/refresh-token.entity';
import { InvalidRefreshTokenException } from '../../domain/exceptions/identity.exceptions';
import { RefreshTokenRepositoryPort } from '../../domain/ports/refresh-token-repository.port';
import { RefreshTokenMapper } from '../mappers/refresh-token.mapper';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';

@Injectable()
export class RefreshTokenRepository implements RefreshTokenRepositoryPort {
  private readonly logger = new Logger(RefreshTokenRepository.name);

  constructor(private readonly prisma: IdentityPrismaService) {}

  async findByTokenHash(tokenHash: string): Promise<RefreshToken | null> {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    return row ? RefreshTokenMapper.toDomain(row) : null;
  }

  async findById(id: string): Promise<RefreshToken | null> {
    const row = await this.prisma.refreshToken.findUnique({ where: { id } });
    return row ? RefreshTokenMapper.toDomain(row) : null;
  }

  async save(token: RefreshToken): Promise<RefreshToken> {
    const data = RefreshTokenMapper.toPersistence(token);
    const row = await this.prisma.refreshToken.upsert({
      where: { id: token.id },
      create: data,
      update: data,
    });
    return RefreshTokenMapper.toDomain(row);
  }

  async replace(old: RefreshToken, next: RefreshToken, inGrace = false): Promise<RefreshToken> {
    const row = await this.prisma.transaction(async (tx) => {
      const created = await tx.refreshToken.create({ data: RefreshTokenMapper.toPersistence(next) });
      // Still live at this instant, or nothing at all: a token used twice at
      // once is replaced once.
      const { count } = await tx.refreshToken.updateMany({
        where: { id: old.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedBy: created.id, replacedInGrace: inGrace },
      });
      if (count !== 1) {
        throw new InvalidRefreshTokenException();
      }
      return created;
    });
    return RefreshTokenMapper.toDomain(row);
  }

  /**
   * As `revokeSession`: one pass does not see a token a renewal is writing in
   * its own transaction; that renewal waits on the row it replaces, commits,
   * and the next pass takes its token.
   */
  async revokeAllForUser(userId: string, at: Date = new Date()): Promise<void> {
    for (let pass = 0; pass < 5; pass += 1) {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: at },
      });
      const standing = await this.prisma.refreshToken.findFirst({
        where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (!standing) {
        return;
      }
    }
    // Said, by ids only: a token still standing after every pass is worth knowing.
    this.logger.warn(`A token still stands after revoking every token of account ${userId}`);
  }

  async revokeSession(sessionId: string): Promise<void> {
    for (let pass = 0; pass < 5; pass += 1) {
      await this.prisma.refreshToken.updateMany({
        where: { sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const standing = await this.prisma.refreshToken.findFirst({
        where: { sessionId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (!standing) {
        return;
      }
    }
  }

  async deleteExpired(): Promise<number> {
    // The clock read here, never given: the cut-off cannot be moved forward.
    const before = new Date();
    const { count } = await this.prisma.refreshToken.deleteMany({
      where: { expiresAt: { lt: before } },
    });
    return count;
  }
}
