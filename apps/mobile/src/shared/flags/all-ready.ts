/**
 * Every screen still closed, opened at once — for trying them on a phone
 * against the dev API, before each is opened for good. Read from
 * `EXPO_PUBLIC_ALL_READY === '1'` only, and in a development bundle only:
 * `eas.json` never sets it (a test reads it), and a release build has
 * `__DEV__` false whatever the variable says.
 *
 * Not the position at the roll call: it waits for the legal opinion
 * (docs/31), and nothing opens it but its own flag.
 */
export const ALL_READY: boolean = __DEV__ && process.env.EXPO_PUBLIC_ALL_READY === '1';
