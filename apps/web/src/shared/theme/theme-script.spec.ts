// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8');

describe('the theme script', () => {
  it('reaches the layout as text: its module is not one the browser must load first', () => {
    const from = /import \{ THEME_INIT_SCRIPT \} from '@\/([^']+)'/.exec(read('app/layout.tsx'))?.[1];
    expect(from).toBeTruthy();
    const source = read(`${from}.ts`);
    expect(source).toContain('export const THEME_INIT_SCRIPT');
    expect(source).not.toMatch(/^\s*['"]use client['"]/m);
    expect(source).not.toMatch(/^import /m);
  });
});
