import { vi } from 'vitest';
import { configure } from '@testing-library/react';

/**
 * How long `findBy*` and `waitFor` keep looking. Testing Library's default is
 * one second: enough on an idle machine, not when the whole suite runs beside
 * the API's, the builds and other sessions — the first render of a page then
 * pays the import of everything it needs, and a passing test fails for being
 * late. A test that waits for something that never comes still fails, a few
 * seconds later; nothing that passes now would pass by chance.
 */
configure({ asyncUtilTimeout: 5_000 });

// `server-only` refuses to load outside React's server build; the tests run the
// server modules in Node, where that guard has nothing to guard.
vi.mock('server-only', () => ({}));

// jsdom has no layout, and so no scrolling to an element: nothing happens, as
// for one already on screen. A test that cares puts a spy in its place.
if (typeof Element !== 'undefined') {
  Element.prototype.scrollIntoView ??= () => undefined;
}
