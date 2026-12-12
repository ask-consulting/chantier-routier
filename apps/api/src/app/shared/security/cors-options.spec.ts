import { Controller, Module, Post } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEND_ID_HEADER, SESSION_ATTEMPT_HEADER } from '@chantia/shared';
import { corsOptions } from './cors-options';

const ORIGIN = 'https://web.test';

/** A browser asks first (a preflight): a header it was not allowed blocks the call itself. */
describe('the preflight', () => {
  let app: NestFastifyApplication;
  beforeAll(async () => {
    @Controller('suppliers')
    class SuppliersController {
      @Post()
      create(): void {}
    }
    @Module({ controllers: [SuppliersController] })
    class PreflightModule {}
    app = (await Test.createTestingModule({ imports: [PreflightModule] }).compile()).createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.enableCors(corsOptions([ORIGIN]));
    await app.init();
  });
  afterAll(() => app.close());

  const preflight = (origin: string) =>
    app.inject({
      method: 'OPTIONS',
      url: '/suppliers',
      headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': `authorization,content-type,${SEND_ID_HEADER}` },
    });

  it('lets the web send the id of a sending', async () => {
    const { headers } = await preflight(ORIGIN);
    expect(headers['access-control-allow-origin']).toBe(ORIGIN);
    const allowed = String(headers['access-control-allow-headers']).toLowerCase().split(/,\s*/);
    expect(allowed).toEqual(expect.arrayContaining(['authorization', 'content-type', SEND_ID_HEADER]));
    // For the phone alone.
    expect(allowed).not.toContain(SESSION_ATTEMPT_HEADER);
  });

  it('answers another origin without allowing it, and without failing', async () => {
    const { headers, statusCode } = await preflight('https://elsewhere.test');
    expect(headers['access-control-allow-origin']).toBeUndefined();
    expect(statusCode).toBeLessThan(500);
  });
});
