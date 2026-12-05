import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto';
import { IdentityConfig } from '../../config/identity.config';

/** The rules of an invitation's code (ticket #126). */
export const INVITATION_CODE = {
  digits: 6,
  /** How long a code is good for. */
  ttlMinutes: 15,
  /** Wrong tries on one code: at this many, it is spent. */
  maxAttempts: 5,
  /** Codes sent an hour, per invitation. */
  perHour: 3,
  /** Codes sent over the invitation's whole life: then an administrator resends it. */
  perInvitation: 10,
  /** Wrong codes for one invited account, whatever its link — a resend does not start it over. */
  perAccount: 20,
  perAccountWindowMs: 24 * 3_600_000,
  /** Resends of one invitation an hour: each one starts the code's own limits over. */
  resendsPerHour: 5,
} as const;

/**
 * The key the codes are kept under, derived from the access-token secret — no
 * new variable for a deployment to forget. HKDF with its own label, so the
 * code's key says nothing of the JWT's. Rotating the JWT secret voids the codes
 * in flight: at 15 minutes, acceptable.
 */
export function deriveInvitationCodeKey(jwtSecret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', jwtSecret, Buffer.alloc(0), 'chantia/invitation-code', 32));
}

/**
 * Making and checking the code sent to an invited address. Only its HMAC is
 * stored, bound to the invitation: a 6-digit code hashed plainly would fall to
 * a leaked table in a second, and a code from one invitation is worth nothing
 * on another.
 */
@Injectable()
export class InvitationCodes {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    this.key = deriveInvitationCodeKey(config.getOrThrow<IdentityConfig>('identity').accessTokenSecret);
  }

  /** A fresh code: 6 digits, leading zeros kept. */
  issue(): string {
    return randomInt(0, 10 ** INVITATION_CODE.digits)
      .toString()
      .padStart(INVITATION_CODE.digits, '0');
  }

  hash(invitationId: string, code: string): string {
    return createHmac('sha256', this.key).update(`${invitationId}:${code}`).digest('hex');
  }

  /** Whether `code` is the one stored for this invitation — in constant time. */
  matches(invitationId: string, code: string, stored: string | null): boolean {
    if (!stored || !/^\d{6}$/.test(code)) {
      // The same work as a real comparison: the answer's time says nothing.
      this.hash(invitationId, '000000');
      return false;
    }
    const given = Buffer.from(this.hash(invitationId, code), 'hex');
    const expected = Buffer.from(stored, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
}
