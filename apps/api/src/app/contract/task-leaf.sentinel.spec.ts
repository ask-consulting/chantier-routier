import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **A task linked to contract items stays a leaf of the planning.** Its share
 * of each item, and soon its progress, are measured on it; a line added under
 * it would silently turn it into a sum.
 *
 * Today nothing can break that rule: planning lines are created only all at
 * once, on a worksite that has none (`createIfEmpty`), and by the demo seeder
 * on fresh data — no line is ever added under an existing one, nor moved.
 *
 * This sentinel fails the day that stops being true. Whoever adds a way to
 * create or re-parent a line then has to refuse a parent that carries items
 * (`form.errors.taskHasContractItems`, 409), test it, and list the new write
 * below.
 */

const SRC = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

/** Every write that can bring a planning line into being, file by file. */
const KNOWN_CREATIONS: Record<string, number> = {
  // createIfEmpty: the whole planning, on a worksite without one.
  'app/planning/infrastructure/repositories/worksite-plan.repository.ts': 1,
  // The demonstration, written on fresh data.
  'scripts/seed/demo-seeder.ts': 1,
};

describe('a linked task stays a leaf', () => {
  const files = sources(SRC).map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }));

  it('creates planning lines only where no line can land under a linked task', () => {
    const creations = Object.fromEntries(
      files
        .map(({ path, text }) => [path, (text.match(/worksiteTask\.(create|createMany|upsert)\(/g) ?? []).length] as const)
        .filter(([, count]) => count > 0),
    );
    expect(creations).toEqual(KNOWN_CREATIONS);
  });

  it('never moves a line under another one', () => {
    const moves = files.filter(({ text }) => /worksiteTask\.update(Many)?\(\{[^;]*\bparentId\b/s.test(text));
    expect(moves.map(({ path }) => path)).toEqual([]);
  });
});
