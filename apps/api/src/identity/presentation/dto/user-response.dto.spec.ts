import { describe, expect, it } from 'vitest';
import { ExternalRole, Permission, permissionsForRole, UserRole } from '@chantia/shared';
import { User } from '../../domain/entities/user.entity';
import { CurrentUserResponseDto } from './user-response.dto';

/** What /auth/me and PATCH /auth/preferences tell an account it may do. */
describe('CurrentUserResponseDto', () => {
  const staff = User.create({ id: 'u', organizationId: 'org', email: 'a@b.tn', firstName: 'A', lastName: 'B', role: UserRole.FOREMAN });
  const outside = User.create({
    id: 'moe',
    organizationId: 'org',
    email: 'moe@bet.tn',
    firstName: 'Sana',
    lastName: 'Mejri',
    externalRole: ExternalRole.ENGINEER,
  });

  it('gives a member of staff the permissions of their role', () => {
    expect(CurrentUserResponseDto.fromDomain(staff).permissions).toEqual([...permissionsForRole(UserRole.FOREMAN)]);
  });

  it('gives an outside party the permissions of its grant — not those of « worker », its stored role', () => {
    const grant = { accesses: [{ permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['ws'] }] };

    const dto = CurrentUserResponseDto.fromDomain(outside, grant);

    expect(dto.permissions).toEqual([Permission.WORKSITE_READ]);
    expect(dto.permissions).not.toEqual([...permissionsForRole(UserRole.WORKER)]);
  });
});
