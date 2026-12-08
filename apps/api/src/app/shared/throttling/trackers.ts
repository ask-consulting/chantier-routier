import { createHash, timingSafeEqual } from 'node:crypto';
import { isIPv4, isIPv6 } from 'node:net';
import { AUTH_USER_KEY, RequestWithUser } from '../auth/authenticated-user';

/** What the rate limiter needs off an incoming request, and nothing more. */
export interface ThrottledRequest extends RequestWithUser {
  /** Peer address as Fastify saw it — the socket, not the header. */
  ip?: string;
  /** Parsed body. Guards run before the validation pipe, so this is raw input. */
  body?: unknown;
  /** Route parameters, raw as well. */
  params?: unknown;
}

/** The throttler hands trackers an untyped bag; narrow it here, once. */
export function asThrottledRequest(req: Record<string, unknown>): ThrottledRequest {
  return req as unknown as ThrottledRequest;
}

const FORWARDED_FOR = 'x-forwarded-for';

/**
 * Sent by the web server (BFF) with the calls it makes for a browser: the
 * shared secret, and the browser's address. Never accepted from a browser —
 * not in the CORS allowed headers — and never logged.
 */
export const BFF_SECRET_HEADER = 'x-chantia-bff';
export const BFF_CLIENT_IP_HEADER = 'x-chantia-client-ip';

/** Longest textual IPv6 address with an embedded IPv4 one. */
const MAX_ADDRESS_LENGTH = 45;

/** Fail-closed bucket: an unattributable caller is limited, not waved through. */
const UNATTRIBUTED = 'unknown';

/** An invitation's token is far shorter; anything past this is not one. */
const MAX_TOKEN_LENGTH = 512;

/** Longest address RFC 5321 allows. */
const MAX_EMAIL_LENGTH = 320;

/**
 * The caller's address, counting back through the proxies we actually trust.
 *
 * `X-Forwarded-For` grows left to right: each proxy *appends* the address that
 * connected to it. The left entries are therefore forgeable by the client, and
 * the rightmost `trustedProxyHops` are the ones our own edge wrote. Reading from
 * the right is what makes this unforgeable — take the leftmost entry, the
 * reflex, and every attempt claims a fresh address.
 */
export function resolveClientIp(req: ThrottledRequest, trustedProxyHops: number, bffSecrets: readonly string[] = []): string {
  const relayed = relayedClientIp(req, bffSecrets);
  if (relayed) {
    return relayed;
  }
  return bucketAddress(connectionIp(req, trustedProxyHops));
}

/**
 * The browser's address the web server relays — only with the shared secret
 * (the current one or the previous, during a rotation), each compared in
 * constant time. Anything else about these headers and they are ignored.
 */
function relayedClientIp(req: ThrottledRequest, bffSecrets: readonly string[]): string | null {
  const secret = req.headers[BFF_SECRET_HEADER];
  const address = req.headers[BFF_CLIENT_IP_HEADER];
  if (bffSecrets.length === 0 || typeof secret !== 'string' || typeof address !== 'string') {
    return null;
  }
  const presented = digest(secret);
  // Every secret compared, so the time says nothing of which matched.
  const trusted = bffSecrets.map((known) => timingSafeEqual(presented, digest(known))).includes(true);
  if (!trusted || address.length > MAX_ADDRESS_LENGTH) {
    return null;
  }
  return normalizeAddress(address);
}

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

/**
 * One bucket per client: an IPv4 address as is — an IPv4-mapped IPv6 one
 * brought back to it — and an IPv6 address reduced to its /64, which a single
 * subscriber holds whole and could otherwise walk through. The zone
 * (`%eth0`) goes. Null when it is no address at all.
 */
export function normalizeAddress(raw: string): string | null {
  const address = raw.trim().split('%')[0]!.toLowerCase();
  if (isIPv4(address)) {
    return address;
  }
  if (!isIPv6(address)) {
    return null;
  }
  const groups = ipv6Groups(address);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6]! >> 8, groups[6]! & 0xff, groups[7]! >> 8, groups[7]! & 0xff].join('.');
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address, `::` and an IPv4 tail expanded. */
function ipv6Groups(address: string): number[] {
  let text = address;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail[1]!.split('.').map(Number) as [number, number, number, number];
    text = `${text.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', rest] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = rest ? rest.split(':') : [];
  const missing = rest === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(missing).fill('0'), ...right].map((group) => parseInt(group, 16));
}

/** Normalized when it is an address; the unattributed bucket's name kept as is. */
function bucketAddress(address: string): string {
  return address === UNATTRIBUTED ? address : (normalizeAddress(address) ?? address);
}

/** The address of the connection: the peer, or what our own trusted proxies wrote. */
function connectionIp(req: ThrottledRequest, trustedProxyHops: number): string {
  const peer = req.ip ?? UNATTRIBUTED;
  if (trustedProxyHops <= 0) {
    return peer;
  }

  const header = req.headers[FORWARDED_FOR];
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (!raw) {
    return peer;
  }

  const chain = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  // A chain shorter than advertised means a misconfigured hop count, or a
  // stripped header. Either way the peer address is the honest answer.
  return chain[chain.length - trustedProxyHops] ?? peer;
}

/**
 * Who the request is trying to authenticate as — the one thing an attacker
 * cannot rotate away from, since it is the target.
 *
 * Falls back to the authenticated account so a credential *change* is limited
 * per person too. Returns `null` when the route names nobody, which is the
 * signal to skip this limiter: bucketing every subject-less request together
 * would let traffic on `/auth/refresh` lock out `/auth/login`.
 */
export function resolveCredentialSubject(req: ThrottledRequest): string | null {
  const body: unknown = req.body;
  if (typeof body === 'object' && body !== null && 'email' in body) {
    const email: unknown = (body as { email: unknown }).email;
    // Raw body, so anything could be here: a non-string is not an identity.
    if (typeof email === 'string') {
      // Clamped rather than rejected, or padding the field would be the way
      // past this limiter.
      const normalized = email.trim().toLowerCase().slice(0, MAX_EMAIL_LENGTH);
      if (normalized) {
        return `email:${normalized}`;
      }
    }
  }

  const caller = req[AUTH_USER_KEY];
  return caller ? `user:${caller.id}` : null;
}

/**
 * The invitation a request is about, by its link (#126): its preview, the code
 * asked for it, the acceptances made with it share one bucket — whoever holds
 * the link, from wherever. Kept hashed: the bucket's key is not a credential.
 * Null when the request carries no link: that limiter then stands aside.
 */
export function resolveInvitationSubject(req: ThrottledRequest): string | null {
  const token = stringField(req.params, 'token') ?? stringField(req.body, 'token');
  return token
    ? `invitation:${createHash('sha256').update(token.slice(0, MAX_TOKEN_LENGTH)).digest('hex').slice(0, 32)}`
    : null;
}

/** A non-empty string field of a raw object, or null. */
function stringField(source: unknown, key: string): string | null {
  if (typeof source !== 'object' || source === null || !(key in source)) {
    return null;
  }
  const value: unknown = (source as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
