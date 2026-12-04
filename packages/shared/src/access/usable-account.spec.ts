import { describe, expect, it } from 'vitest';
import { isUsableAccount } from './usable-account';

describe('isUsableAccount', () => {
  const usable = { active: true, joinedAt: new Date('2026-12-01'), passwordHash: 'scrypt$x' };

  it('is an active account the person joined, with a password', () => {
    expect(isUsableAccount(usable)).toBe(true);
  });

  it('is not an invitation — even when the person already has a password elsewhere', () => {
    expect(isUsableAccount({ ...usable, joinedAt: null })).toBe(false);
  });

  it('is not a deactivated account, nor one without a password', () => {
    expect(isUsableAccount({ ...usable, active: false })).toBe(false);
    expect(isUsableAccount({ ...usable, passwordHash: null })).toBe(false);
  });
});
