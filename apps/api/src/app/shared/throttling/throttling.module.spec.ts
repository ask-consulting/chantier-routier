import { Body, CanActivate, Controller, ExecutionContext, Injectable, Post, UseGuards } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerGuard, minutes } from '@nestjs/throttler';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import throttlingConfig from '@config/throttling.config';
import { corsOptions } from '../security/cors-options';
import { SessionsRateLimit, SkipRateLimit } from './skip-rate-limit.decorator';
import { IDENTITY_THROTTLER, ThrottlingModule } from './throttling.module';

/**
 * The wiring, end to end.
 *
 * `trackers.spec.ts` pins what the limiter counts; this pins that it counts at
 * all — the guard is reachable, both named limiters are live, `@SkipRateLimit()`
 * really exempts, and the allowance is shared across routes. Each of those is a
 * way the feature could ship looking correct and doing nothing.
 */

const IP_LIMIT = 4;
const IDENTITY_LIMIT = 2;

@Controller('probe')
@UseGuards(ThrottlerGuard)
class ProbeController {
  @Post('login')
  login(@Body() _body: unknown): string {
    return 'ok';
  }

  @Post('other')
  other(@Body() _body: unknown): string {
    return 'ok';
  }

  /** Signed in, nothing in the body: counted per account (« Mes appareils »). */
  @Post('mine')
  @Throttle({ [IDENTITY_THROTTLER]: { limit: 2, ttl: minutes(1) } })
  mine(): string {
    return 'ok';
  }

  @Post('exempt')
  @SkipRateLimit()
  exempt(@Body() _body: unknown): string {
    return 'ok';
  }
}

/** Stands for the authentication guard: the caller named by a header, as the token would. */
@Injectable()
class SignedIn implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Record<string, unknown> & { headers: Record<string, string> }>();
    const account = request.headers['x-account'];
    if (account) {
      request['authUser'] = { id: account };
    }
    return true;
  }
}

describe('ThrottlingModule', () => {
  let app: NestFastifyApplication;

  beforeEach(async () => {
    process.env.THROTTLE_IP_LIMIT = String(IP_LIMIT);
    process.env.THROTTLE_IDENTITY_LIMIT = String(IDENTITY_LIMIT);
    process.env.TRUSTED_PROXY_HOPS = '0';

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [throttlingConfig] }),
        ThrottlingModule,
      ],
      controllers: [ProbeController],
      providers: [{ provide: APP_GUARD, useClass: SignedIn }],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.THROTTLE_IP_LIMIT;
    delete process.env.THROTTLE_IDENTITY_LIMIT;
    delete process.env.TRUSTED_PROXY_HOPS;
  });

  function post(url: string, payload: unknown = {}): Promise<{ statusCode: number }> {
    return app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });
  }

  it('refuses once the address has spent its allowance', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < IP_LIMIT + 1; attempt += 1) {
      statuses.push((await post('/probe/other')).statusCode);
    }

    expect(statuses.slice(0, IP_LIMIT)).toEqual(Array(IP_LIMIT).fill(201));
    expect(statuses.at(-1)).toBe(429);
  });

  it('refuses on the email well before the address limit is reached', async () => {
    const body = { email: 'chef@chantia.fr', password: 'wrong' };

    const statuses: number[] = [];
    for (let attempt = 0; attempt < IDENTITY_LIMIT + 1; attempt += 1) {
      statuses.push((await post('/probe/login', body)).statusCode);
    }

    expect(statuses.slice(0, IDENTITY_LIMIT)).toEqual(Array(IDENTITY_LIMIT).fill(201));
    expect(statuses.at(-1)).toBe(429);
  });

  it('spends one allowance across routes, not one per route', async () => {
    // The regression this guards: the library's default key includes the handler
    // name, so an attacker would get a fresh budget on every endpoint.
    const body = { email: 'chef@chantia.fr', password: 'wrong' };
    for (let attempt = 0; attempt < IDENTITY_LIMIT; attempt += 1) {
      await post('/probe/login', body);
    }

    const { statusCode } = await post('/probe/other', body);

    expect(statusCode).toBe(429);
  });

  it('keeps separate emails on separate allowances', async () => {
    for (let attempt = 0; attempt < IDENTITY_LIMIT; attempt += 1) {
      await post('/probe/login', { email: 'chef@chantia.fr' });
    }

    const { statusCode } = await post('/probe/login', { email: 'autre@chantia.fr' });

    expect(statusCode).toBe(201);
  });

  it('counts a signed-in caller by account where the body names nobody — each account on its own', async () => {
    const as = (account: string) => app.inject({ method: 'POST', url: '/probe/mine', headers: { 'x-account': account } });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      statuses.push((await as('account-1')).statusCode);
    }
    // Refused by the account's limit: three requests are still within the address's four.
    expect(statuses).toEqual([201, 201, 429]);
    expect((await as('account-2')).statusCode).toBe(201);
  });

  it('lets an exempt route through past both limits', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < IP_LIMIT + IDENTITY_LIMIT + 2; attempt += 1) {
      statuses.push((await post('/probe/exempt', { email: 'chef@chantia.fr' })).statusCode);
    }

    expect(statuses.every((status) => status === 201)).toBe(true);
  });
});

@Controller('auth')
@UseGuards(ThrottlerGuard)
class SessionsProbeController {
  @Post('revoke')
  @SessionsRateLimit()
  revoke(): string {
    return 'ok';
  }

  @Post('revoke-others')
  @SessionsRateLimit()
  revokeOthers(): string {
    return 'ok';
  }

  /** Counted in the identity bucket, as /auth/switch and /auth/change-password are. */
  @Post('switch')
  switch(): string {
    return 'ok';
  }
}

describe('ending sessions: a bucket of their own (« Mes appareils »)', () => {
  let app: NestFastifyApplication;

  beforeEach(async () => {
    // The address's limit out of the way: the account's buckets are what is looked at.
    process.env.THROTTLE_IP_LIMIT = '100';
    process.env.THROTTLE_IDENTITY_LIMIT = '5';
    process.env.TRUSTED_PROXY_HOPS = '0';
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [throttlingConfig] }), ThrottlingModule],
      controllers: [SessionsProbeController],
      providers: [{ provide: APP_GUARD, useClass: SignedIn }],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.THROTTLE_IP_LIMIT;
    delete process.env.THROTTLE_IDENTITY_LIMIT;
    delete process.env.TRUSTED_PROXY_HOPS;
  });

  const as = (account: string, route: string) =>
    app.inject({ method: 'POST', url: `/auth/${route}`, headers: { 'x-account': account } });

  it('refuses the eleventh revocation in a minute — and the account still switches, and still ends its other sessions', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      statuses.push((await as('account-1', 'revoke')).statusCode);
    }
    expect(statuses).toEqual([...Array(10).fill(201), 429]);
    // Not the identity bucket: switching is untouched.
    expect((await as('account-1', 'switch')).statusCode).toBe(201);
    // Each route its own bucket; each account its own.
    expect((await as('account-1', 'revoke-others')).statusCode).toBe(201);
    expect((await as('account-2', 'revoke')).statusCode).toBe(201);
  });

  it('leaves routes not marked out of it', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push((await as('account-1', 'switch')).statusCode);
    }
    // The identity limit (5), not the sessions one (10).
    expect(statuses).toEqual([...Array(5).fill(201), 429]);
  });
});

describe('ThrottlingModule — the browser behind the web server', () => {
  const SECRET = 'bff-secret-for-the-tests-only';
  let app: NestFastifyApplication | undefined;

  async function start(secret: string | null): Promise<NestFastifyApplication> {
    process.env.THROTTLE_IP_LIMIT = String(IP_LIMIT);
    process.env.THROTTLE_IDENTITY_LIMIT = String(IDENTITY_LIMIT);
    process.env.TRUSTED_PROXY_HOPS = '0';
    if (secret) {
      process.env.BFF_SHARED_SECRET = secret;
    }
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [throttlingConfig] }), ThrottlingModule],
      controllers: [ProbeController],
      providers: [{ provide: APP_GUARD, useClass: SignedIn }],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  }

  afterEach(async () => {
    await app?.close();
    app = undefined;
    for (const name of ['THROTTLE_IP_LIMIT', 'THROTTLE_IDENTITY_LIMIT', 'TRUSTED_PROXY_HOPS', 'BFF_SHARED_SECRET']) {
      delete process.env[name];
    }
  });

  /** A call relayed by the web server — every one from the same peer — for one browser. */
  const relayed = (server: NestFastifyApplication, browser: string, secret = SECRET, url = '/probe/other', payload: object = {}) =>
    server.inject({ method: 'POST', url, payload, headers: { 'x-chantia-bff': secret, 'x-chantia-client-ip': browser } });

  const spend = async (call: () => Promise<{ statusCode: number }>, times: number) => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < times; attempt += 1) {
      statuses.push((await call()).statusCode);
    }
    return statuses;
  };

  it('counts two browsers behind the same web server apart', async () => {
    const server = await start(SECRET);
    expect(await spend(() => relayed(server, '198.51.100.1'), IP_LIMIT + 1)).toContain(429);
    // The other browser, same web server: its allowance is whole.
    expect(await spend(() => relayed(server, '198.51.100.2'), IP_LIMIT)).toEqual(Array(IP_LIMIT).fill(201));
  });

  it('believes no relayed address without the secret — a wrong one, or none configured', async () => {
    const server = await start(SECRET);
    const statuses = [];
    for (let attempt = 0; attempt < IP_LIMIT + 1; attempt += 1) {
      statuses.push((await relayed(server, `198.51.100.${attempt + 10}`, 'not-the-secret')).statusCode);
    }
    // Each call claimed a fresh address: all counted on the peer all the same.
    expect(statuses.at(-1)).toBe(429);
  });

  it('with no secret configured, a relayed address changes nothing', async () => {
    const server = await start(null);
    const statuses = [];
    for (let attempt = 0; attempt < IP_LIMIT + 1; attempt += 1) {
      statuses.push((await relayed(server, `198.51.100.${attempt + 10}`, '')).statusCode);
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it('leaves a direct caller — the phone — counted on its own address, as before', async () => {
    const server = await start(SECRET);
    await spend(() => relayed(server, '198.51.100.1'), IP_LIMIT + 1);
    // The relayed browser spent its allowance; the phone, on the peer address, did not.
    expect((await server.inject({ method: 'POST', url: '/probe/other', payload: {} })).statusCode).toBe(201);
  });

  it('never writes the secret anywhere — and says once when there is none', async () => {
    const said: string[] = [];
    const capture = (...args: unknown[]) => void said.push(args.map(String).join(' '));
    const spies = [
      vi.spyOn(Logger.prototype, 'log').mockImplementation(capture),
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(capture),
      vi.spyOn(Logger.prototype, 'error').mockImplementation(capture),
      vi.spyOn(console, 'log').mockImplementation(capture),
      vi.spyOn(console, 'warn').mockImplementation(capture),
      vi.spyOn(console, 'error').mockImplementation(capture),
    ];
    const server = await start(SECRET);
    await spend(() => relayed(server, '198.51.100.1'), IP_LIMIT + 1);
    await relayed(server, '198.51.100.1', `${SECRET}-wrong`);
    await server.close();
    app = undefined;
    delete process.env.BFF_SHARED_SECRET;
    await start(null);
    spies.forEach((spy) => spy.mockRestore());

    expect(said.join('\n')).not.toContain(SECRET);
    expect(said.filter((line) => line.includes('BFF_SHARED_SECRET is not set'))).toHaveLength(1);
  });

  it('is never a header a browser may send: not in the CORS allowed headers', () => {
    const main = readFileSync(join(__dirname, '../../../main.ts'), 'utf-8');
    expect(main).toContain('app.enableCors(corsOptions(allowedOrigins));');
    const allowed = String((corsOptions([]) as { allowedHeaders: string[] }).allowedHeaders);
    expect(allowed).toContain('Authorization');
    expect(allowed.toLowerCase()).not.toContain('x-chantia');
  });

  it('still counts the email whatever address it comes from', async () => {
    const server = await start(SECRET);
    const body = { email: 'chef@chantia.fr', password: 'wrong' };
    const statuses = [];
    for (let attempt = 0; attempt < IDENTITY_LIMIT + 1; attempt += 1) {
      statuses.push((await relayed(server, `198.51.100.${attempt + 20}`, SECRET, '/probe/login', body)).statusCode);
    }
    expect(statuses.slice(0, IDENTITY_LIMIT)).toEqual(Array(IDENTITY_LIMIT).fill(201));
    expect(statuses.at(-1)).toBe(429);
  });
});
