import { describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { deriveInvitationCodeKey, InvitationCodes } from './invitation-code.service';

const codes = (secret = 'jwt-secret') =>
  new InvitationCodes({ getOrThrow: () => ({ accessTokenSecret: secret }) } as unknown as ConfigService);

describe('deriveInvitationCodeKey', () => {
  it('derives a 32-byte key of its own from the JWT secret — stable, and not the secret', () => {
    const key = deriveInvitationCodeKey('jwt-secret');

    expect(key).toHaveLength(32);
    expect(key.equals(deriveInvitationCodeKey('jwt-secret'))).toBe(true);
    expect(key.equals(deriveInvitationCodeKey('another'))).toBe(false);
    expect(key.toString('utf8')).not.toContain('jwt-secret');
  });
});

describe('InvitationCodes', () => {
  it('issues 6 digits, zeros kept', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(codes().issue()).toMatch(/^\d{6}$/);
    }
  });

  it('keeps an HMAC bound to the invitation: the same code is worth nothing on another', () => {
    const c = codes();
    const stored = c.hash('inv-1', '123456');

    expect(stored).not.toContain('123456');
    expect(c.matches('inv-1', '123456', stored)).toBe(true);
    expect(c.matches('inv-2', '123456', stored)).toBe(false);
    expect(c.matches('inv-1', '123457', stored)).toBe(false);
  });

  it('refuses no code stored, or anything but 6 digits', () => {
    const c = codes();

    expect(c.matches('inv-1', '123456', null)).toBe(false);
    expect(c.matches('inv-1', '12345', c.hash('inv-1', '12345'))).toBe(false);
  });

  it('voids the codes in flight when the JWT secret rotates', () => {
    expect(codes('new-secret').matches('inv-1', '123456', codes('old-secret').hash('inv-1', '123456'))).toBe(false);
  });
});
