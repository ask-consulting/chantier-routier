import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Tailwind 4 gives buttons the default cursor. The hand is put back once, in
 * the base layer — a list of Paramètres never has to remember it.
 */
describe('the hand on what acts', () => {
  const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
  /** The base layer alone, to its closing brace: a rule moved out of it does not count. */
  const base = (() => {
    const start = css.indexOf('{', css.indexOf('@layer base'));
    let depth = 0;
    for (let at = start; at < css.length; at += 1) {
      depth += css[at] === '{' ? 1 : css[at] === '}' ? -1 : 0;
      if (depth === 0) {
        return css.slice(start, at + 1);
      }
    }
    return '';
  })();

  it('is given in the base layer to buttons, and never to a disabled one', () => {
    const rule = /button:not\(:disabled\)[^{]*\{\s*cursor:\s*pointer;\s*\}/.exec(base);
    expect(rule).not.toBeNull();
    expect(rule![0]).toMatch(/\[role='button'\]:not\(\[aria-disabled='true'\]\)/);
    // A box's whole label is clicked, not only the box.
    expect(rule![0]).toMatch(/label:has\(> input:is\(\[type='checkbox'\], \[type='radio'\]\):not\(:disabled\)\)/);
  });
});
