#!/usr/bin/env node
/**
 * Every page of the web rendered once on the server, every `*_READY` open.
 *
 * What it catches: a page that fails only when the server renders it — a
 * function passed from a server page to a client component (#370), a server
 * import in a client module. Vitest renders components, never the React
 * server tree, so the unit tests cannot see these; the regex guard
 * (`src/test/server-pages.spec.ts`) sees some of them in the source. This sees
 * them in the rendered page.
 *
 * It needs the smoke build first, which swaps the readiness module so that
 * every switch is open, into its own folder (`apps/web/src/shared/config/smoke-build.ts`):
 *
 *   cp apps/web/tsconfig.json apps/web/tsconfig.smoke.json
 *   CHANTIA_SMOKE_BUILD=1 NEXT_PUBLIC_API_URL=http://127.0.0.1:4599 pnpm --filter @chantia/web build
 *   node scripts/smoke-pages.mjs
 *
 * The build points `next-env.d.ts` at its own folder: this script puts it back.
 *
 * There is no API in the CI: a small stand-in listens where the build points,
 * and keeps what it is asked. No page asks the API anything from the server
 * today — the screens read it from the browser — so a request reaching it
 * fails the run: a page that starts to needs its answer written here, with
 * the contract's shape, rather than an « API unreachable » taken for a defect.
 *
 * Fails on a page answering anything but 200 — a 404 too, unless the page is
 * in `NOT_FOUND`, and a redirection, unless the page is in `REDIRECTS` with
 * where it goes: a session lost and every page
 * sent to /login would otherwise pass without one page rendered — on an error
 * in the server's log, or on a build that did not swap the readiness module
 * (a bundler that ignores the webpack hook, `--turbopack`, would do it
 * without a word).
 */
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'apps', 'web');
const DIST = join(WEB, '.next-smoke');
const API_PORT = Number(process.env.SMOKE_API_PORT ?? 4599);
const WEB_PORT = Number(process.env.SMOKE_WEB_PORT ?? 4598);
/** Any id in a path: the page renders its « not found » or its loading state, never a crash. */
const AN_ID = '00000000-0000-4000-8000-000000000000';
/**
 * The pages that redirect by design, signed in, and where to: none today. A
 * page that starts to is written here, or the run fails.
 */
const REDIRECTS = new Map([]);
/**
 * The pages that answer 404 by design, every switch open: the demo's, gone
 * once the real feed is open (docs/26, `ACTIVITY_FEED_READY`). Checked to
 * answer 404 — never left rendering a demo — and to still be in the build:
 * a page removed leaves its line here, never a stale one.
 */
const NOT_FOUND = new Set(['/feed', '/notifications', `/posts/${AN_ID}`, '/publish']);
/** What `readiness.smoke.ts` leaves in the build: the proof the swap was done. */
const SWAPPED = 'chantiaSmokeReadiness';
/** Lines of the server's log that mean a page failed to render. */
const SERVER_ERROR = /⨯|Error:|Functions cannot be passed|Only plain objects/;

/** The pages of the build, from its own manifest: a page added is checked without editing this. */
function pagesOfBuild() {
  const manifest = JSON.parse(readFileSync(join(DIST, 'app-path-routes-manifest.json'), 'utf8'));
  return Object.entries(manifest)
    .filter(([file]) => file.endsWith('/page') && !file.startsWith('/_'))
    .map(([, path]) => path.replace(/\[[^\]]+\]/g, AN_ID))
    .sort();
}

/** The swapped module is in the server's code of the build, or the switches were not opened. */
function swapped(dir = join(DIST, 'server')) {
  return readdirSync(dir).some((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return swapped(path);
    }
    return name.endsWith('.js') && readFileSync(path, 'utf8').includes(SWAPPED);
  });
}

function standInApi() {
  const asked = [];
  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ statusCode: 404, message: 'not served by the smoke stand-in' }));
  });
  return new Promise((resolve) => server.listen(API_PORT, '127.0.0.1', () => resolve({ server, asked })));
}

function startWeb(log) {
  const web = spawn('pnpm', ['exec', 'next', 'start', '-p', String(WEB_PORT), '-H', '127.0.0.1'], {
    cwd: WEB,
    env: { ...process.env, CHANTIA_SMOKE_BUILD: '1', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  web.stdout.on('data', (chunk) => log.push(...chunk.toString().split('\n')));
  web.stderr.on('data', (chunk) => log.push(...chunk.toString().split('\n')));
  return web;
}

async function ready(deadline) {
  while (Date.now() < deadline) {
    try {
      await fetch(`http://127.0.0.1:${WEB_PORT}/login`, { redirect: 'manual' });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error('the web did not start');
}

/** The smoke build rewrites `next-env.d.ts` for its folder: back to the committed one. */
function restoreNextEnv() {
  const file = join(WEB, 'next-env.d.ts');
  const text = readFileSync(file, 'utf8');
  if (text.includes('./.next-smoke/')) {
    writeFileSync(file, text.replaceAll('./.next-smoke/', './.next/'));
  }
}

restoreNextEnv();
const started = Date.now();
const log = [];
const api = await standInApi();
const web = startWeb(log);
const failures = [];
try {
  await ready(Date.now() + 60_000);
  if (!swapped()) {
    throw new Error(`the build did not swap the readiness module (no « ${SWAPPED} » in ${DIST}/server): the switches are not open`);
  }
  const pages = pagesOfBuild();
  const stale = [...NOT_FOUND].filter((page) => !pages.includes(page));
  if (stale.length > 0) {
    failures.push(`in NOT_FOUND but not in the build — take them out: ${stale.join(', ')}`);
  }
  for (const locale of ['fr', 'ar']) {
    for (const page of pages) {
      const response = await fetch(`http://127.0.0.1:${WEB_PORT}${page}`, {
        redirect: 'manual',
        // Somebody signed in, as far as the server can tell, in each language.
        headers: { cookie: `chantia.refresh=smoke; chantia.locale=${locale}` },
      });
      const body = await response.text();
      // A redirection decided once the page has begun to stream comes as a 200 whose body redirects.
      const streamed = /<meta id="__next-page-redirect"[^>]*url=([^"]+)"/.exec(body) ?? /NEXT_REDIRECT;[a-z]+;([^;]+);/.exec(body);
      const to = response.headers.get('location') ?? streamed?.[1] ?? null;
      const expected = REDIRECTS.get(page);
      const gone = NOT_FOUND.has(page);
      const fine = gone
        ? response.status === 404 && to === null
        : expected === undefined
          ? response.status === 200 && to === null
          : to !== null && new URL(to, 'http://x').pathname === expected;
      if (!fine) {
        const wanted = gone ? ', expected 404 (a demo page, gone once the real feed is open)' : expected ? `, expected a redirection to ${expected}` : ', expected 200 and a page rendered';
        failures.push(`${page} (${locale}): ${response.status}${to ? ` → ${to}` : ''}${wanted}`);
      }
    }
  }
  // Let the last lines of the log arrive.
  await new Promise((resolve) => setTimeout(resolve, 500));
  const errors = log.filter((line) => SERVER_ERROR.test(line));
  if (errors.length > 0) {
    failures.push(`the server logged errors:\n  ${errors.slice(0, 20).join('\n  ')}`);
  }
  if (api.asked.length > 0) {
    failures.push(`a page asked the API from the server — answer it in the stand-in, with the contract's shape:\n  ${api.asked.join('\n  ')}`);
  }
  console.log(`${pages.length} pages × 2 languages rendered in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} catch (error) {
  failures.push(String(error));
} finally {
  // The process group it started, and nothing else.
  try {
    process.kill(-web.pid, 'SIGTERM');
  } catch {
    // Already gone.
  }
  api.server.close();
}

if (failures.length > 0) {
  console.error(`Smoke test failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('Every page renders on the server.');
