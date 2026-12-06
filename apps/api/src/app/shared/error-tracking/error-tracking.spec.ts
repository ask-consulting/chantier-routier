import { BadRequestException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DomainException } from '../domain/domain.exception';
import { describeError, errorTrackingOptions, isReportable, NOTHING_COLLECTED } from './error-tracking';

class Refused extends DomainException {
  readonly kind = 'conflict' as const;
}

describe('starting the error tracking', () => {
  it('starts nothing without a DSN — locally, in CI, in the tests', () => {
    expect(errorTrackingOptions({})).toBeNull();
    expect(errorTrackingOptions({ SENTRY_DSN: '   ' })).toBeNull();
  });

  it('names the release by the commit, Render’s first', () => {
    const dsn = 'https://key@o0.ingest.de.sentry.io/1';
    expect(errorTrackingOptions({ SENTRY_DSN: dsn, RENDER_GIT_COMMIT: 'abc1234', GIT_SHA: 'def5678' })?.release).toBe('abc1234');
    expect(errorTrackingOptions({ SENTRY_DSN: dsn, GIT_SHA: 'def5678' })?.release).toBe('def5678');
    expect(errorTrackingOptions({ SENTRY_DSN: dsn })).not.toHaveProperty('release');
    expect(errorTrackingOptions({ SENTRY_DSN: dsn, SENTRY_ENVIRONMENT: 'dev', NODE_ENV: 'production' })?.environment).toBe('dev');
  });

  it('sets up no tracing, no breadcrumb, and collects nothing at the source', () => {
    const options = errorTrackingOptions({ SENTRY_DSN: 'https://key@o0.ingest.de.sentry.io/1' })!;
    expect(options).not.toHaveProperty('tracesSampleRate');
    expect(options).not.toHaveProperty('tracesSampler');
    expect(options.maxBreadcrumbs).toBe(0);
    expect(options.beforeBreadcrumb?.({ message: 'GET /x' })).toBeNull();
    expect(options.includeLocalVariables).toBe(false);
    expect(options.dataCollection).toBe(NOTHING_COLLECTED);
    expect(NOTHING_COLLECTED).toMatchObject({ userInfo: false, cookies: false, httpBodies: [], urlQueryParams: false, stackFrameVariables: false, databaseQueryData: false });
  });
});

describe('the configuration given to the SDK, frozen', () => {
  // A new version of the SDK must not change it in silence: any difference
  // here is a decision to take again, with the expert (docs/18).
  it('is exactly this', () => {
    const { beforeSend, beforeBreadcrumb, ...rest } = errorTrackingOptions({
      SENTRY_DSN: 'https://key@o0.ingest.de.sentry.io/1',
      SENTRY_ENVIRONMENT: 'dev',
      RENDER_GIT_COMMIT: 'abc1234',
    })!;
    expect(rest).toEqual({
      dsn: 'https://key@o0.ingest.de.sentry.io/1',
      environment: 'dev',
      release: 'abc1234',
      includeLocalVariables: false,
      maxBreadcrumbs: 0,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: { request: { allow: ['content-type', 'user-agent', 'accept-language'] }, response: false },
        httpBodies: [],
        urlQueryParams: false,
        graphQL: { document: false, variables: false },
        genAI: { inputs: false, outputs: false },
        mcp: { inputs: false, outputs: false },
        databaseQueryData: false,
        queues: false,
        stackFrameVariables: false,
        frameContextLines: 0,
      },
    });
    expect(beforeBreadcrumb?.({ message: 'x' })).toBeNull();
    expect(typeof beforeSend).toBe('function');
  });

  it('is with the SDK at the version pinned', async () => {
    const manifest = (await import('../../../../package.json')).default as { dependencies: Record<string, string> };
    expect(manifest.dependencies['@sentry/nestjs']).toBe('11.23.0');
  });
});

describe('what is worth a report', () => {
  it('is the unexpected: a 500 or more, or an error that is no answer', () => {
    expect(isReportable(new Error('boom'))).toBe(true);
    expect(isReportable(new ServiceUnavailableException())).toBe(true);
    expect(isReportable(new HttpException('x', 500))).toBe(true);
    expect(isReportable({ statusCode: 503 })).toBe(true);
    expect(isReportable('a string thrown')).toBe(true);
  });

  it('is never an answer of 4xx: a business refusal, the validation, the throttler, a 404', () => {
    expect(isReportable(new Refused('taken'))).toBe(false);
    expect(isReportable(new BadRequestException(['amount must be a number']))).toBe(false);
    expect(isReportable(new ThrottlerException())).toBe(false);
    expect(isReportable(new NotFoundException())).toBe(false);
    // Fastify's own errors carry their status.
    expect(isReportable(Object.assign(new Error('Route GET:/x not found'), { statusCode: 404 }))).toBe(false);
    expect(isReportable(Object.assign(new Error('Body is too large'), { statusCode: 413 }))).toBe(false);
  });
});

describe('an error said in a log line', () => {
  it('is its name and code, never its message', () => {
    expect(describeError(Object.assign(new Error('Key (name)=(Chantier X)'), { code: 'P2002' }))).toBe('Error P2002');
    expect(describeError(new TypeError('amel@b.tn'))).toBe('TypeError');
    expect(describeError(Object.assign(new Error('x'), { code: 'Chantier X' }))).toBe('Error');
    expect(describeError('amel@b.tn')).toBe('unknown error');
  });
});

describe('instrument.ts', () => {
  afterEach(() => {
    vi.doUnmock('@sentry/nestjs');
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it('calls no init without a DSN, and one with', async () => {
    const init = vi.fn();
    vi.doMock('@sentry/nestjs', () => ({ init }));
    vi.stubEnv('SENTRY_DSN', '');
    vi.resetModules();
    await import('../../../instrument');
    expect(init).not.toHaveBeenCalled();

    vi.stubEnv('SENTRY_DSN', 'https://key@o0.ingest.de.sentry.io/1');
    vi.resetModules();
    await import('../../../instrument');
    expect(init).toHaveBeenCalledTimes(1);
  });
});
