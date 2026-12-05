import { describe, expect, it } from 'vitest';
import { visibleIdentity } from './visible-identity';

/** What a company may see of an account — the one place that decides. */
describe('visibleIdentity', () => {
  const person = { firstName: 'Sana', lastName: 'Mejri', locale: 'ar', lastLoginAt: new Date('2026-12-01') };

  it('shows a person invited by a second company under the name and language that company typed — no sign-in', () => {
    expect(
      visibleIdentity({ joinedAt: null, invitedFirstName: 'S.', invitedLastName: 'M', invitedLocale: 'fr', person }),
    ).toEqual({ firstName: 'S.', lastName: 'M', locale: 'fr', lastLoginAt: null });
  });

  it('shows the person once they joined — whatever was typed', () => {
    expect(
      visibleIdentity({ joinedAt: new Date(), invitedFirstName: 'S.', invitedLastName: 'M', invitedLocale: 'fr', person }),
    ).toEqual({ firstName: 'Sana', lastName: 'Mejri', locale: 'ar', lastLoginAt: person.lastLoginAt });
  });

  it('shows a new person’s invitation under their name, with no sign-in', () => {
    expect(
      visibleIdentity({ joinedAt: null, invitedFirstName: null, invitedLastName: null, invitedLocale: null, person }),
    ).toEqual({ firstName: 'Sana', lastName: 'Mejri', locale: 'ar', lastLoginAt: null });
  });
});
