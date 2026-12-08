import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **A task linked to contract items stays a leaf of the planning.** Its share
 * of each item, and soon its progress, are measured on it; a line added under
 * it would silently turn it into a sum.
 *
 * Planning lines are created all at once on a worksite that has none
 * (`createIfEmpty`, and from the proposal of docs/28), by the demo seeder on fresh data, and one by one by hand
 * (`addLine`, docs/22) — which refuses a parent that carries items, or holds
 * anything else, with 409 `taskInUse` (tested in planning-edit.int). No line
 * is ever moved.
 *
 * This sentinel fails the day another way appears. Whoever adds one has to
 * refuse a parent that carries items, test it, and list the new write below.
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
  // createIfEmpty: the whole planning, on a worksite without one; addLine: one line, under an untouched one.
  'app/planning/infrastructure/repositories/worksite-plan.repository.ts': 2,
  // The planning proposed from the schedule (docs/28): a whole planning, under the worksite's lock,
  // on a worksite without one — each linked task a leaf, nothing under it (plan-proposal-http.int).
  'app/planning/infrastructure/repositories/plan-proposal.repository.ts': 1,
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
