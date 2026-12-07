import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Tailwind 4 gives buttons the default cursor. The hand is put back once, in
 * the base layer — a list of Paramètres never has to remember it.
 */
describe('the hand on what acts', () => {
  const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
  const base = css.slice(css.indexOf('@layer base'));

  it('is given in the base layer to buttons, and never to a disabled one', () => {
    const rule = /button:not\(:disabled\)[^{]*\{\s*cursor:\s*pointer;\s*\}/.exec(base);
    expect(rule).not.toBeNull();
    expect(rule![0]).toMatch(/\[role='button'\]:not\(\[aria-disabled='true'\]\)/);
  });
});
