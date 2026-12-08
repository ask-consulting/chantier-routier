import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { User } from '../../domain/entities/user.entity';
import { ExternalRole, UserRole } from '@chantia/shared';
import { UpdatePreferencesDto } from './update-preferences.dto';
import { UpdateUserDto } from './update-user.dto';

/**
 * An outside account's role gives rights (4b: the engineer signs the
 * measurements). It is set when the account is invited, and changed by no
 * one after — neither an administrator nor the account itself: no route
 * takes it, and the API's pipe refuses a field it does not know.
 */
describe('an outside account’s role, once invited', () => {
  // As main.ts sets it up.
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

  it.each([
    ['PATCH /users/:id', UpdateUserDto],
    ['PATCH /auth/preferences', UpdatePreferencesDto],
  ] as const)('is refused in %s', async (_route, Dto) => {
    await expect(
      pipe.transform({ externalRole: ExternalRole.ENGINEER }, { type: 'body', metatype: Dto as never }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('survives every change made to the account', () => {
    const laboratory = User.create({
      id: 'u',
      organizationId: 'org',
      email: 'labo@example.tn',
      firstName: 'Labo',
      lastName: 'Sud',
      role: UserRole.WORKER,
      externalRole: ExternalRole.LABORATORY,
    });

    const changed = laboratory
      .withProfile({ firstName: 'Laboratoire', role: UserRole.FOREMAN, active: false })
      .withLocale(laboratory.locale)
      .withLastLoginAt(new Date());

    expect(changed.externalRole).toBe(ExternalRole.LABORATORY);
  });
});
