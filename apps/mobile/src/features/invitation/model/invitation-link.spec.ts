import { invitationTokenFrom } from './invitation-link';

const TOKEN = 'aB3xK9-qZ_7mN2pL5rT8';

describe('the invitation link (PR4)', () => {
  it('takes the token from the fragment of an invitation link', () => {
    expect(invitationTokenFrom(`chantia://invitation#${TOKEN}`)).toBe(TOKEN);
    expect(invitationTokenFrom(`chantia:///invitation#${TOKEN}`)).toBe(TOKEN);
  });

  it('takes nothing else by the scheme: no other path, no token in the path or the query, no action', () => {
    for (const url of [
      `chantia://invitation/${TOKEN}`,
      `chantia://invitation?token=${TOKEN}`,
      `chantia://session#${TOKEN}`,
      `chantia://sign-out#${TOKEN}`,
      `chantia://invitation/accept#${TOKEN}`,
      `https://www.chantia.tn/invitation#${TOKEN}`,
      `other://invitation#${TOKEN}`,
    ]) {
      expect(invitationTokenFrom(url)).toBeNull();
    }
  });

  it('refuses a fragment that is not a token', () => {
    expect(invitationTokenFrom('chantia://invitation#')).toBeNull();
    expect(invitationTokenFrom('chantia://invitation#short')).toBeNull();
    expect(invitationTokenFrom(`chantia://invitation#${TOKEN}&next=/menu`)).toBeNull();
    expect(invitationTokenFrom(`chantia://invitation#${'x'.repeat(513)}`)).toBeNull();
    expect(invitationTokenFrom(null)).toBeNull();
  });
});
