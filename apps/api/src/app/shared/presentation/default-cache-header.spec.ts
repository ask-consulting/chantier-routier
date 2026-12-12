import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { CanActivate, Controller, ForbiddenException, Get, Header, NotFoundException, Param, Post, Res, UseGuards } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { FastifyReply } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultCacheHeader } from './default-cache-header';

const HOUR = 'private, max-age=3600';

class Closed implements CanActivate {
  canActivate(): boolean {
    throw new ForbiddenException();
  }
}

@Controller()
class ProbeController {
  @Get('plain')
  plain(): object {
    return { some: 'one' };
  }
  @Post('plain')
  post(): object {
    return {};
  }
  @Get('raw')
  raw(@Res() reply: FastifyReply): void {
    void reply.header('Content-Type', 'text/csv').send(Buffer.from('a;b'));
  }
  @Get('catalog/:id')
  @Header('Cache-Control', HOUR)
  catalog(@Param('id') id: string): object {
    if (id === 'unknown') {
      throw new NotFoundException();
    }
    if (id === 'broken') {
      throw new Error('down');
    }
    return { id };
  }
  @Get('closed')
  @Header('Cache-Control', HOUR)
  @UseGuards(Closed)
  closed(): object {
    return {};
  }
}

describe('the default cache header', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [ProbeController] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter({ routerOptions: { ignoreTrailingSlash: true } }), { logger: false });
    // In main.ts's order.
    defaultCacheHeader(app.getHttpAdapter().getInstance());
    app.enableCors({ origin: true });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(() => app.close());

  const ask = (url: string, method: 'GET' | 'POST' | 'HEAD' | 'OPTIONS' = 'GET', headers: Record<string, string> = {}) => app.inject({ method, url, headers });

  it('says no-store on every answer whose route says nothing, however it is sent', async () => {
    for (const [url, method, status] of [['/plain', 'GET', 200], ['/plain', 'POST', 201], ['/plain', 'HEAD', 200], ['/raw', 'GET', 200]] as const) {
      const reply = await ask(url, method);
      expect([reply.statusCode, reply.headers['cache-control']], `${method} ${url}`).toEqual([status, 'no-store']);
    }
    const preflight = await ask('/plain', 'OPTIONS', { origin: 'https://example.test', 'access-control-request-method': 'GET' });
    expect([preflight.statusCode, preflight.headers['cache-control']]).toEqual([204, 'no-store']);
  });

  it('keeps what a route says of itself — on its success alone, never on a refusal', async () => {
    expect((await ask('/catalog/roads')).headers['cache-control']).toBe(HOUR);
    for (const [url, status] of [['/catalog/unknown', 404], ['/catalog/broken', 500], ['/closed', 403], ['/nowhere', 404]] as const) {
      const reply = await ask(url);
      expect([reply.statusCode, reply.headers['cache-control']], url).toEqual([status, 'no-store']);
    }
  });

  it('gives no validator to ask again with: the same request with one gets the whole answer, never a 304', async () => {
    const first = await ask('/plain');
    expect(first.headers).not.toHaveProperty('etag');
    expect(first.headers).not.toHaveProperty('last-modified');
    const again = await ask('/plain', 'GET', { 'if-none-match': '*', 'if-modified-since': new Date().toUTCString() });
    expect([again.statusCode, again.headers['cache-control'], again.body]).toEqual([200, 'no-store', first.body]);
  });
});

describe('the routes that may be kept', () => {
  const SRC = join(__dirname, '..', '..', '..');
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
  const sources = files(SRC).filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'));
  const text = (file: string) => readFileSync(file, 'utf8');

  it('are the catalogs common to every company, and no other', () => {
    // Added here only for an answer the same for every account and company.
    const kept = sources.flatMap((file) => [...text(file).matchAll(/['"]cache-control['"]\s*,\s*['"`]([^'"`]*)/gi)].filter((match) => match[1] !== 'no-store').map((match) => `${relative(SRC, file)} — ${match[1]}`));
    expect(kept.sort()).toEqual([
      `app/equipment/presentation/controllers/equipment-catalog.controller.ts — ${HOUR}`,
      `app/material/presentation/controllers/material.controller.ts — ${HOUR}`,
      `app/plan-library/presentation/controllers/plan-template.controller.ts — ${HOUR}`,
      `app/plan-library/presentation/controllers/plan-template.controller.ts — ${HOUR}`,
    ]);
  });

  it('are served by an API that registers the default before its routes, and no validator', () => {
    const main = text(join(SRC, 'main.ts'));
    expect(main).toMatch(/\n {2}defaultCacheHeader\(app\.getHttpAdapter\(\)\.getInstance\(\)\);/);
    expect(main.indexOf('defaultCacheHeader(app')).toBeLessThan(main.indexOf('app.listen('));
    expect(text(join(SRC, '..', 'package.json'))).not.toMatch(/@fastify\/(etag|caching)/);
  });
});
