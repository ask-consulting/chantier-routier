import { describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { AUTH_USER_KEY } from '../auth/authenticated-user';
import { ThrottledRequest, normalizeAddress, resolveClientIp, resolveCredentialSubject, resolveInvitationSubject } from './trackers';

/**
 * Rate limiting is only worth what its tracker is worth: bucket on a value the
 * caller controls and every attempt lands somewhere fresh, so the ceiling is
 * never reached. These pin the two places that could quietly go that way —
 * reading the wrong end of `X-Forwarded-For`, and trusting an unshaped body.
 */

const PEER = '10.0.0.9';
const CLIENT = '203.0.113.7';

function aRequest(overrides: Partial<ThrottledRequest> = {}): ThrottledRequest {
  return { ip: PEER, headers: {}, ...overrides };
}

describe('resolveClientIp', () => {
  it('uses the peer address when no proxy is trusted', () => {
    const req = aRequest({ headers: { 'x-forwarded-for': CLIENT } });

    expect(resolveClientIp(req, 0)).toBe(PEER);
  });

  it('reads the entry our own proxy appended, not the one the caller sent', () => {
    // What an attacker sends: a forged address, hoping to pick their bucket.
    // What the edge does: append the address that actually connected to it.
    const req = aRequest({ headers: { 'x-forwarded-for': `1.2.3.4, ${CLIENT}` } });

    expect(resolveClientIp(req, 1)).toBe(CLIENT);
  });

  it('gives a forging caller the same bucket every time', () => {
    const first = aRequest({ headers: { 'x-forwarded-for': `9.9.9.1, ${CLIENT}` } });
    const second = aRequest({ headers: { 'x-forwarded-for': `9.9.9.2, ${CLIENT}` } });

    expect(resolveClientIp(first, 1)).toBe(resolveClientIp(second, 1));
  });

  it('counts back through several trusted hops', () => {
    const req = aRequest({ headers: { 'x-forwarded-for': `1.2.3.4, ${CLIENT}, 10.0.0.1` } });

    expect(resolveClientIp(req, 2)).toBe(CLIENT);
  });

  it('falls back to the peer when the chain is shorter than the hop count', () => {
    const req = aRequest({ headers: { 'x-forwarded-for': CLIENT } });

    expect(resolveClientIp(req, 3)).toBe(PEER);
  });

  it('falls back to the peer when the header is absent', () => {
    expect(resolveClientIp(aRequest(), 1)).toBe(PEER);
  });

  it('tolerates whitespace and a repeated header', () => {
    const req = aRequest({ headers: { 'x-forwarded-for': ['1.2.3.4', `  ${CLIENT}  `] } });

    expect(resolveClientIp(req, 1)).toBe(CLIENT);
  });

  it('still returns a bucket when the peer address is missing', () => {
    const req: ThrottledRequest = { headers: {} };

    expect(resolveClientIp(req, 0)).toBe('unknown');
  });
});

describe('the address the web server relays', () => {
  const CURRENT = 'current-secret-for-the-tests-only';
  const PREVIOUS = 'previous-secret-for-the-tests-only';
  const SECRETS = [CURRENT, PREVIOUS];
  const BROWSER = '198.51.100.23';
  const relayed = (secret: unknown, address: unknown = BROWSER) =>
    aRequest({ headers: { 'x-chantia-bff': secret, 'x-chantia-client-ip': address } as ThrottledRequest['headers'] });

  it('is believed with the current secret, and with the previous one during a rotation', () => {
    expect(resolveClientIp(relayed(CURRENT), 0, SECRETS)).toBe(BROWSER);
    expect(resolveClientIp(relayed(PREVIOUS), 0, SECRETS)).toBe(BROWSER);
  });

  it('is ignored with a wrong secret, a longer or shorter one, an empty one, or a repeated header', () => {
    for (const secret of ['wrong', `${CURRENT}x`, CURRENT.slice(0, -1), '', [CURRENT, CURRENT], undefined]) {
      expect(resolveClientIp(relayed(secret), 0, SECRETS)).toBe(PEER);
    }
  });

  it('is ignored when the API has no secret at all — the current rule stands', () => {
    expect(resolveClientIp(relayed(CURRENT), 0, [])).toBe(PEER);
    expect(resolveClientIp(relayed(''), 0, [])).toBe(PEER);
  });

  it('is ignored when it is no address, repeated, or too long — and the current rule stands', () => {
    for (const address of ['not-an-ip', '999.1.1.1', '', [BROWSER, BROWSER], `${'1'.repeat(40)}.1.1.1`, '1.2.3.4, 5.6.7.8']) {
      expect(resolveClientIp(relayed(CURRENT, address), 0, SECRETS)).toBe(PEER);
    }
  });

  it('changes nothing for a direct caller behind our edge: without the secret, the edge’s entry is read from the right', () => {
    // The phone through Render: one trusted hop. It may send the relay's address header — never the secret.
    const req = aRequest({ headers: { 'x-forwarded-for': `1.2.3.4, ${CLIENT}`, 'x-chantia-client-ip': '9.9.9.9' } });

    expect(resolveClientIp(req, 1, SECRETS)).toBe(CLIENT);
    expect(resolveClientIp(req, 1, [])).toBe(CLIENT);
  });

  it('counts two browsers behind the same web server apart', () => {
    expect(resolveClientIp(relayed(CURRENT, '198.51.100.1'), 0, SECRETS)).not.toBe(resolveClientIp(relayed(CURRENT, '198.51.100.2'), 0, SECRETS));
  });
});

describe('normalizeAddress', () => {
  it('keeps an IPv4 address, and brings an IPv4-mapped IPv6 one back to it', () => {
    expect(normalizeAddress('203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeAddress('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeAddress('::FFFF:cb00:7107')).toBe('203.0.113.7');
    expect(normalizeAddress('0:0:0:0:0:ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeAddress('::ffff:203.0.113.7%eth0')).toBe('203.0.113.7');
  });

  it('reduces an IPv6 address to its /64, written one way, and drops the zone', () => {
    const one = normalizeAddress('2001:db8:aa:1::1');
    expect(one).toBe('2001:db8:aa:1::/64');
    expect(normalizeAddress('2001:0DB8:00aa:0001:ffff:ffff:ffff:ffff')).toBe(one);
    expect(normalizeAddress('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(normalizeAddress('2001:db8:aa:2::1')).not.toBe(one);
    expect(normalizeAddress('::1')).toBe('0:0:0:0::/64');
  });

  it('is null for what is no address', () => {
    for (const raw of ['', 'localhost', '1.2.3', '2001:db8::g', '1.2.3.4/24']) {
      expect(normalizeAddress(raw)).toBeNull();
    }
  });
});

describe('resolveCredentialSubject', () => {
  it('buckets on the email being tried', () => {
    const req = aRequest({ body: { email: 'chef@chantia.fr', password: 'x' } });

    expect(resolveCredentialSubject(req)).toBe('email:chef@chantia.fr');
  });

  it('normalises case and padding into a single bucket', () => {
    const spaced = aRequest({ body: { email: '  Chef@Chantia.FR ' } });
    const plain = aRequest({ body: { email: 'chef@chantia.fr' } });

    expect(resolveCredentialSubject(spaced)).toBe(resolveCredentialSubject(plain));
  });

  it('clamps an over-long value instead of letting it escape the limiter', () => {
    const padded = aRequest({ body: { email: `${'a'.repeat(400)}@chantia.fr` } });
    const paddedMore = aRequest({ body: { email: `${'a'.repeat(500)}@chantia.fr` } });

    expect(resolveCredentialSubject(padded)).not.toBeNull();
    expect(resolveCredentialSubject(padded)).toBe(resolveCredentialSubject(paddedMore));
  });

  it('ignores a non-string email rather than trusting the raw body', () => {
    // Guards run before ValidationPipe, so the body is whatever was posted.
    expect(resolveCredentialSubject(aRequest({ body: { email: { $ne: null } } }))).toBeNull();
    expect(resolveCredentialSubject(aRequest({ body: { email: ['a@b.fr'] } }))).toBeNull();
    expect(resolveCredentialSubject(aRequest({ body: { email: '   ' } }))).toBeNull();
    expect(resolveCredentialSubject(aRequest({ body: 'not an object' }))).toBeNull();
  });

  it('falls back to the authenticated account, so a password change is limited too', () => {
    const req = aRequest({
      body: { currentPassword: 'x', newPassword: 'y' },
      [AUTH_USER_KEY]: {
        id: 'user-1',
        organizationId: 'org-1',
        role: UserRole.ADMIN,
        email: 'chef@chantia.fr',
        grant: { accesses: [] },
        external: false, externalRole: null,
      },
    });

    expect(resolveCredentialSubject(req)).toBe('user:user-1');
  });

  it('returns null when the request names nobody, so the limiter skips it', () => {
    // Token rotation and invitation preview: bucketing these together would let
    // one route's traffic lock out another's.
    expect(resolveCredentialSubject(aRequest({ body: { refreshToken: 'abc' } }))).toBeNull();
    expect(resolveCredentialSubject(aRequest())).toBeNull();
  });
});

describe('resolveInvitationSubject — an invitation’s link (#126)', () => {
  it('buckets the preview, the code requested and the acceptances on the link — hashed', () => {
    const fromParams = resolveInvitationSubject(aRequest({ params: { token: 'abc-token' } }));
    const fromBody = resolveInvitationSubject(aRequest({ body: { token: 'abc-token', code: '123456', password: 'x' } }));

    expect(fromParams).toMatch(/^invitation:[0-9a-f]{32}$/);
    expect(fromBody).toBe(fromParams);
    expect(fromParams).not.toContain('abc-token');
  });

  it('stands aside for a request with no link', () => {
    expect(resolveInvitationSubject(aRequest({ body: { email: 'a@b.tn' } }))).toBeNull();
  });

  it('leaves the identity limiter on the address: the person is the target', () => {
    expect(resolveCredentialSubject(aRequest({ body: { token: 't', email: 'Moe@Bet.tn' } }))).toBe('email:moe@bet.tn');
  });
});
