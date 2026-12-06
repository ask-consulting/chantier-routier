import { describe, expect, it } from 'vitest';
import config from '../../../next.config';

/** The invitation page tells no other site where it came from (#166), in either form of its address. */
describe('the invitation page’s headers', () => {
  it('sends Referrer-Policy: no-referrer on /invitation and /invitation/<anything>', async () => {
    const rules = (await config.headers?.()) ?? [];
    for (const source of ['/invitation', '/invitation/:path*']) {
      const rule = rules.find((candidate) => candidate.source === source);
      expect(rule?.headers).toContainEqual({ key: 'Referrer-Policy', value: 'no-referrer' });
    }
  });
});
