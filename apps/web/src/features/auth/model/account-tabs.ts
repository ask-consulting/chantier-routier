/**
 * The browser's tabs share one session, through its cookie: when one of them
 * opens or ends it, the others are told. Only the account's id goes, or null
 * once signed out — never a token, an address or a name.
 *
 * A courtesy, not what keeps the tabs apart: a browser without
 * `BroadcastChannel`, or a tab asleep, finds out at its next renewal.
 */
const CHANNEL = 'chantia:account';

/** Where a tab starts again when the browser's account is no longer its own. */
export const OTHER_ACCOUNT = 'otherAccount';
/** The same, when something was being sent as the account changed: it may not have been saved. */
export const OTHER_ACCOUNT_UNSURE = 'otherAccountUnsure';

export interface AccountTabs {
  tell: (account: string | null) => void;
  close: () => void;
}

/**
 * This tab's end of it. One channel to speak and to listen: a channel never
 * hears itself, so a tab is not told of what it did. Anything but an id or
 * null is ignored.
 */
export function joinTabs(told: (account: string | null) => void): AccountTabs {
  if (typeof BroadcastChannel === 'undefined') {
    return { tell: () => undefined, close: () => undefined };
  }
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }: MessageEvent<{ account?: unknown } | null>) => {
    const account = data?.account;
    if (account === null || typeof account === 'string') {
      told(account);
    }
  };
  return { tell: (account) => channel.postMessage({ account }), close: () => channel.close() };
}
