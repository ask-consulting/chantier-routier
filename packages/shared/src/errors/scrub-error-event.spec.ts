import { describe, expect, it } from 'vitest';
import { SCRUBBED_TEXT_MAX, scrubErrorEvent, scrubText, scrubUrl } from './scrub-error-event';

/** Everything an event must never carry out, each value findable in the JSON if it leaked. */
const SECRETS = [
  'amel@b.tn',
  '0f8fad5b-d9cb-469f-a165-70867728950e',
  '98 12 34 56',
  '+216 98123456',
  '120500',
  'https://files.test/r?sig=abc',
  'Bearer eyJhbGciOiJIUzI1NiJ9abc123',
  'refresh-token-value',
  'Chantier X',
  'motdepasse',
  'secret-bff',
  '203.0.113.7',
];
const leaks = (event: unknown) => SECRETS.filter((secret) => JSON.stringify(event).includes(secret));

const full = () => ({
  event_id: 'e1',
  timestamp: 1_765_000_000,
  level: 'error',
  platform: 'node',
  release: 'abc1234',
  environment: 'dev',
  server_name: 'render-host-1',
  transaction: 'POST /worksites/0f8fad5b-d9cb-469f-a165-70867728950e/expenses',
  message: 'Échec pour amel@b.tn',
  logentry: { message: 'Envoi à %s de %s', params: ['amel@b.tn', 120500, { body: 'motdepasse' }] },
  user: { id: 'u1', email: 'amel@b.tn', ip_address: '203.0.113.7' },
  extra: { body: { password: 'motdepasse' } },
  breadcrumbs: [{ message: 'GET https://files.test/r?sig=abc' }],
  request: {
    method: 'POST',
    url: 'https://api.test/worksites/0f8fad5b-d9cb-469f-a165-70867728950e/expenses?x=refresh-token-value#token=refresh-token-value',
    query_string: 'x=refresh-token-value',
    cookies: { chantia_refresh: 'refresh-token-value' },
    data: { amount: 120500, label: 'Chantier X' },
    env: { REMOTE_ADDR: '203.0.113.7' },
    headers: {
      Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9abc123',
      Cookie: 'chantia_refresh=refresh-token-value',
      'x-chantia-bff': 'secret-bff',
      'x-chantia-client-ip': '203.0.113.7',
      'X-Forwarded-For': '203.0.113.7',
      'Content-Type': 'application/json',
      'User-Agent': 'okhttp/4',
    },
  },
  exception: {
    values: [
      // A chained cause comes first: it is cleaned like the rest.
      { type: 'Error', value: 'cause: call +216 98123456 about https://files.test/r?sig=abc', mechanism: { type: 'chained', handled: true, data: { x: 1 } } },
      {
        type: 'Error',
        value: 'Failed for 0f8fad5b-d9cb-469f-a165-70867728950e: 98 12 34 56, 120500 millimes',
        mechanism: { type: 'generic', handled: false },
        stacktrace: { frames: [{ filename: 'app.js', function: 'record', lineno: 12, colno: 3, in_app: true, vars: { password: 'motdepasse' }, context_line: "const p = 'motdepasse'" }] },
      },
    ],
  },
  tags: { status: 500, task: 'daily-purge', email: 'amel@b.tn' },
  contexts: { runtime: { name: 'node', version: 'v22' }, os: { name: 'Linux', version: '6' }, device: { name: "Amel's phone" }, trace: { trace_id: 't' } },
  sdk: { name: 'sentry.javascript.nestjs', version: '11', packages: [{ name: 'x' }] },
});

describe('scrubText', () => {
  it.each([
    ['https://files.test/r?sig=abc and ftp://h/x', '[url] and [url]'],
    ['write to amel@b.tn now', 'write to [email] now'],
    ['worksite 0f8fad5b-d9cb-469f-a165-70867728950e', 'worksite [id]'],
    ['token eyJhbGciOiJIUzI1NiJ9abc123xyz', 'token [jeton]'],
    ['call 98 12 34 56', 'call [tel]'],
    ['call +216.98-123-456', 'call [tel]'],
    ['call 98123456', 'call [tel]'],
    ['120 millimes and 4500 TND', '# millimes and # TND'],
    ['12 workers', '12 workers'],
    // Eastern Arabic digits, as typed on a phone set to Arabic: masked the same.
    ['اتصل ب ٩٨ ١٢ ٣٤ ٥٦', 'اتصل ب [tel]'],
    ['٩٨١٢٣٤٥٦', '[tel]'],
    ['١٢٠ دينار', '# دينار'],
    ['۱۲۰۰ تومان', '# تومان'],
    ['١٢ عاملا', '١٢ عاملا'],
    ['PrismaClientKnownRequestError in WorksiteRepository', 'PrismaClientKnownRequestError in WorksiteRepository'],
  ])('masks %s', (input, output) => {
    expect(scrubText(input)).toBe(output);
  });

  it('masks in a time that grows with the text at most — a long message never holds the event loop', () => {
    for (const long of ['x'.repeat(100_000), 'a.'.repeat(50_000), 'a@'.repeat(50_000), '@'.repeat(100_000), 'a:/'.repeat(30_000), '1 '.repeat(50_000), 'x'.repeat(1_000_000)]) {
      const started = Date.now();
      scrubText(long);
      scrubUrl(`https://h/${long}`);
      expect(Date.now() - started).toBeLessThan(50);
    }
  });

  it('cuts a long text', () => {
    expect(scrubText('a'.repeat(2_000))).toHaveLength(SCRUBBED_TEXT_MAX);
  });
});

describe('scrubUrl', () => {
  it('keeps the path alone, its ids and numbers masked — no query, no fragment', () => {
    expect(scrubUrl('https://app.test/invitation/0f8fad5b-d9cb-469f-a165-70867728950e?x=1#token=refresh-token-value')).toBe('/invitation/[id]');
    expect(scrubUrl('/workers/123/month/2026-12?x=1')).toBe('/workers/#/month/[tel]');
    expect(scrubUrl('/accept#eyJhbGciOiJIUzI1NiJ9abc123')).toBe('/accept');
  });
});

describe('scrubErrorEvent', () => {
  it('lets nothing out of what was typed, sent or stored — whatever field it sits in', () => {
    const out = scrubErrorEvent(full(), { route: 'POST /worksites/:worksiteId/expenses' });
    expect(leaks(out)).toEqual([]);
  });

  it('keeps what diagnoses: the route, the release, the error, the frames', () => {
    const out = scrubErrorEvent(full(), { route: 'POST /worksites/:worksiteId/expenses' });
    expect(out).toEqual({
      event_id: 'e1',
      timestamp: 1_765_000_000,
      level: 'error',
      platform: 'node',
      release: 'abc1234',
      environment: 'dev',
      transaction: 'POST /worksites/:worksiteId/expenses',
      message: 'Échec pour [email]',
      logentry: { message: 'Envoi à %s de %s', params: ['[email]', '[tel]', '[valeur]'] },
      request: {
        method: 'POST',
        url: '/worksites/:worksiteId/expenses',
        headers: { 'content-type': 'application/json', 'user-agent': 'okhttp/4' },
      },
      exception: {
        values: [
          { type: 'Error', value: 'cause: call [tel] about [url]', mechanism: { type: 'chained', handled: true } },
          {
            type: 'Error',
            value: 'Failed for [id]: [tel], [tel] millimes',
            mechanism: { type: 'generic', handled: false },
            stacktrace: { frames: [{ filename: 'app.js', function: 'record', lineno: 12, colno: 3, in_app: true }] },
          },
        ],
      },
      tags: { status: 500, task: 'daily-purge' },
      contexts: { runtime: { name: 'node', version: 'v22' }, os: { name: 'Linux', version: '6' } },
      sdk: { name: 'sentry.javascript.nestjs', version: '11' },
    });
  });

  it('has no breadcrumbs, user, extra, server name, nor any field it does not know', () => {
    const out = scrubErrorEvent({ ...full(), new_field_of_a_later_sdk: 'amel@b.tn' });
    for (const field of ['breadcrumbs', 'user', 'extra', 'server_name', 'new_field_of_a_later_sdk', 'modules', 'fingerprint']) {
      expect(out).not.toHaveProperty(field);
    }
    expect(out.request).not.toHaveProperty('data');
    expect(out.request).not.toHaveProperty('cookies');
    expect(out.request).not.toHaveProperty('query_string');
    expect(out.request).not.toHaveProperty('env');
  });

  it('reduces a browser’s address to its path, the fragment and its token included, when no route is known', () => {
    const out = scrubErrorEvent({
      transaction: '/invitation',
      request: { url: 'https://app.test/invitation?x=refresh-token-value#token=refresh-token-value' },
    });
    expect(out.request).toEqual({ url: '/invitation' });
    expect(leaks(out)).toEqual([]);
  });

  it('takes the route from the transaction when it is one', () => {
    const out = scrubErrorEvent({ transaction: 'GET /worksites/:worksiteId', request: { method: 'GET', url: 'https://api.test/worksites/0f8fad5b-d9cb-469f-a165-70867728950e?x=1' } });
    expect(out.request).toEqual({ method: 'GET', url: '/worksites/:worksiteId' });
  });

  it('says of a Prisma error its code and model only — never Postgres’s detail', () => {
    const event = {
      exception: {
        values: [
          { type: 'PrismaClientKnownRequestError', value: 'Unique constraint failed: Key (name)=(Chantier X) already exists.' },
          { type: 'PrismaClientUnknownRequestError', value: 'Raw query failed. Code: `P2010`. Message: Key (name)=(Chantier X)' },
        ],
      },
    };
    const out = scrubErrorEvent(event, { prisma: { code: 'P2010', model: 'Worksite' } });
    expect(out.exception).toEqual({
      values: [
        { type: 'PrismaClientKnownRequestError', value: '[prisma]' },
        { type: 'PrismaClientUnknownRequestError', value: 'P2010 Worksite' },
      ],
    });
    expect(leaks(out)).toEqual([]);
    // A code or model that is not one is not said either.
    expect(scrubErrorEvent(event, { prisma: { code: 'Chantier X', model: 'x y' } }).exception).toEqual({
      values: [
        { type: 'PrismaClientKnownRequestError', value: '[prisma]' },
        { type: 'PrismaClientUnknownRequestError', value: '[prisma]' },
      ],
    });
  });

  it('keeps only the tags it is told of', () => {
    expect(scrubErrorEvent({ tags: { status: 500, worker: 'Hedi' } }, { tags: ['worker'] }).tags).toEqual({ worker: 'Hedi' });
  });
});
