import { describe, expect, it, vi } from 'vitest';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { PrismaAccountDirectory } from './account-directory';

describe('PrismaAccountDirectory', () => {
  it('names active accounts of the company only, starting from the accounts', async () => {
    // The tenant filter on `app_users` leaves out another company's id: here,
    // the double answers what the filtered query would.
    const findMany = vi.fn(async (_query: { where: Record<string, unknown> }) => [
      { id: 'mine', joinedAt: new Date(), invitedFirstName: null, invitedLastName: null, invitedLocale: null, person: { firstName: 'Leila', lastName: 'Trabelsi', locale: 'fr', lastLoginAt: null } },
    ]);
    const directory = new PrismaAccountDirectory({ user: { findMany } } as unknown as IdentityPrismaService);

    await expect(directory.activeNames(['mine', 'elsewhere', 'mine'])).resolves.toEqual([
      { id: 'mine', firstName: 'Leila', lastName: 'Trabelsi' },
    ]);
    // From `user` (tenant-filtered), never from `person`; ids deduplicated; active only.
    expect(findMany.mock.calls[0]?.[0].where).toEqual({ id: { in: ['mine', 'elsewhere'] }, active: true });
  });

  it('gives nothing for an id of another company', async () => {
    const findMany = vi.fn(async (_query: unknown) => []);
    const directory = new PrismaAccountDirectory({ user: { findMany } } as unknown as IdentityPrismaService);

    await expect(directory.activeNames(['elsewhere'])).resolves.toEqual([]);
  });

  it('names an invited person by the name the company typed, and sorts on it — never on theirs', async () => {
    const person = (firstName: string, lastName: string) => ({ firstName, lastName, locale: 'fr', lastLoginAt: null });
    const findMany = vi.fn(async (_query: unknown) => [
      { id: 'joined', joinedAt: new Date(), invitedFirstName: null, invitedLastName: null, invitedLocale: null, person: person('Amine', 'Ben Salah') },
      // Signs in elsewhere as « Sana Mejri »; invited here as « S. Zz ».
      { id: 'invited', joinedAt: null, invitedFirstName: 'S.', invitedLastName: 'Zz', invitedLocale: 'fr', person: person('Sana', 'Mejri') },
    ]);
    const directory = new PrismaAccountDirectory({ user: { findMany } } as unknown as IdentityPrismaService);

    await expect(directory.activeNames(['joined', 'invited'])).resolves.toEqual([
      { id: 'joined', firstName: 'Amine', lastName: 'Ben Salah' },
      { id: 'invited', firstName: 'S.', lastName: 'Zz' },
    ]);
  });
});
