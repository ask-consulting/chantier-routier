import { describe, expect, it } from 'vitest';
import { scrubErrorEvent } from '../errors/scrub-error-event';
import { isSessionAttempt, isWebSessionAttempt, SESSION_ATTEMPT_HEADER } from './session-attempt';

const ATTEMPT = '0123456789abcdef'.repeat(4);

describe('the attempt of a session request', () => {
  it('is 32 bytes in lower-case hexadecimal, and nothing else', () => {
    expect(isSessionAttempt(ATTEMPT)).toBe(true);
    // Sent twice, the server reads both joined, or a list.
    for (const value of [undefined, null, '', ATTEMPT.slice(1), `${ATTEMPT}0`, ATTEMPT.toUpperCase(), `${ATTEMPT}\n`, ` ${ATTEMPT}`, `${ATTEMPT}, ${ATTEMPT}`, [ATTEMPT], 'g'.repeat(64)]) {
      expect([value, isSessionAttempt(value)]).toEqual([value, false]);
    }
  });

  it('of the web is a `b`, then the same: neither is ever the other', () => {
    const web = `b${ATTEMPT}`;
    expect([isWebSessionAttempt(web), isSessionAttempt(web)]).toEqual([true, false]);
    for (const value of [undefined, null, '', ATTEMPT, `b${'b'.repeat(63)}`, `b${web}`, `B${ATTEMPT}`, `b${ATTEMPT.toUpperCase()}`, `${web}\n`, ` ${web}`, `${web}, ${web}`, [web]]) {
      expect([value, isWebSessionAttempt(value)]).toEqual([value, false]);
    }
  });

  it('never leaves with an error report', () => {
    const event = { request: { method: 'POST', url: 'https://api.test/auth/refresh', headers: { [SESSION_ATTEMPT_HEADER]: ATTEMPT, 'X-Session-Attempt': ATTEMPT, 'user-agent': 'chantia' } } };
    const sent = scrubErrorEvent(event as never, {} as never);
    expect(JSON.stringify(sent)).toContain('chantia');
    expect(JSON.stringify(sent)).not.toContain(ATTEMPT);
  });
});
