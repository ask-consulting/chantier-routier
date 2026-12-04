import { describe, expect, it } from 'vitest';
import { User } from './user.entity';

/** Usable = active, joined, and a person with a password — one rule (isUsableAccount). */
describe('User.canAuthenticate', () => {
  const account = (overrides: Partial<Parameters<typeof User.create>[0]> = {}) =>
    User.create({
      id: 'u',
      organizationId: 'org',
      email: 'a@b.tn',
      firstName: 'A',
      lastName: 'B',
      passwordHash: 'scrypt$x',
      joinedAt: new Date('2026-11-01'),
      ...overrides,
    });

  it('opens a joined, active account with a password', () => {
    expect(account().canAuthenticate()).toBe(true);
  });

  it('does not open an invitation — even when the person already has a password from another company', () => {
    expect(account({ joinedAt: null }).canAuthenticate()).toBe(false);
  });

  it('carries the joining through a change', () => {
    const joined = account();
    expect(joined.withPasswordHash('scrypt$y').joinedAt).toEqual(joined.joinedAt);
  });
});
