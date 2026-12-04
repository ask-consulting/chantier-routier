import { Person as PrismaPerson, Prisma, User as PrismaUser } from '@prisma/client';
import { ExternalRole, Locale, UserRole } from '@chantia/shared';
import { User } from '../../domain/entities/user.entity';

/** An account as identity reads it: always with the person it belongs to. */
export type AccountRow = PrismaUser & { person: PrismaPerson };

/** Every read of an account: the person comes with it, through the account — never the other way. */
export const WITH_PERSON = { include: { person: true } } as const;

/**
 * `User` is the account and its person, read together. Writing splits them
 * again: what is the account's (`toAccount`) and what is the person's
 * (`toPerson`) — never one for the other.
 */
export class UserMapper {
  static toDomain(row: AccountRow): User {
    return User.create({
      id: row.id,
      organizationId: row.organizationId,
      personId: row.personId,
      email: row.person.email,
      passwordHash: row.person.passwordHash,
      firstName: row.person.firstName,
      lastName: row.person.lastName,
      role: row.role as UserRole,
      active: row.active,
      workerId: row.workerId,
      locale: row.person.locale as Locale,
      lastLoginAt: row.person.lastLoginAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      externalRole: row.externalRole as ExternalRole | null,
      joinedAt: row.joinedAt,
    });
  }

  static toAccount(user: User): Omit<Prisma.UserUncheckedCreateInput, 'personId'> {
    return {
      id: user.id,
      organizationId: user.organizationId,
      role: user.role,
      active: user.active,
      workerId: user.workerId,
      kind: user.kind,
      externalRole: user.externalRole,
      joinedAt: user.joinedAt,
    };
  }

  static toPerson(user: User): Prisma.PersonCreateInput {
    return {
      id: user.personId,
      email: User.normalizeEmail(user.email),
      passwordHash: user.passwordHash,
      firstName: user.firstName,
      lastName: user.lastName,
      locale: user.locale,
      lastLoginAt: user.lastLoginAt,
    };
  }

  static toPerson(user: User): Prisma.PersonCreateInput {
    return {
      id: user.personId,
      email: User.normalizeEmail(user.email),
      passwordHash: user.passwordHash,
      firstName: user.firstName,
      lastName: user.lastName,
      locale: user.locale,
      lastLoginAt: user.lastLoginAt,
    };
  }
}
