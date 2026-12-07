import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A route's page is a server component unless it says `'use client'`, and a
 * function written there cannot reach a client component as a prop: Next
 * refuses to render the page (« Functions cannot be passed directly to Client
 * Components »). The unit tests render the screens, never the pages, so they
 * do not see it. A slot (`owed={(id) => …}`) is composed in a client file of
 * the route instead.
 */
const APP = join(__dirname, '../app');

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return pages(path);
    }
    return /^(page|layout)\.tsx$/.test(name) ? [path] : [];
  });
}

/** An arrow function given as a JSX prop: `x={(a) => …}`, `x={a => …}`, or behind a `?`. */
const ARROW_PROP = /=\{[^{}]*?(\([^()]*\)|\b\w+)\s*=>/;

describe('the pages of the app router', () => {
  const server = pages(APP).filter((path) => !/^\s*['"]use client['"]/.test(readFileSync(path, 'utf8')));

  it('are found', () => {
    expect(server.length).toBeGreaterThan(10);
  });

  it('never write a function as a prop in a server component', () => {
    const offenders = server.filter((path) => ARROW_PROP.test(readFileSync(path, 'utf8'))).map((path) => relative(APP, path));
    expect(offenders).toEqual([]);
  });
});
