import { Redirect } from 'expo-router';

/**
 * Only reserves the middle slot of the tab bar: its button opens `/compose` as
 * a sheet instead of switching here. Reached by a typed URL, it sends you home.
 *
 * Not named like the sheet: a `(tabs)` group adds nothing to the URL, so a tab
 * called `add` and a screen called `add` were the same address, and « + »
 * opened this empty tab.
 */
export default function AddPlaceholder() {
  return <Redirect href="/" />;
}
