import { Body, Controller, Get, Module, Param, Post, ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerException } from '@nestjs/throttler';
import * as Sentry from '@sentry/nestjs';
import { IsInt } from 'class-validator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DomainException } from '../domain/domain.exception';
import { errorTrackingOptions, reportError } from './error-tracking';
import { ReportingExceptionFilter } from './reporting-exception.filter';

/**
 * The real SDK, with a transport that keeps what would leave: what the
 * reporting sends, and what it does not, end to end.
 */
type Envelope = [unknown, [{ type: string }, Record<string, unknown>][]];
const sent: Envelope[] = [];
const events = () => sent.flatMap(([, items]) => items.filter(([header]) => header.type === 'event').map(([, event]) => event));

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SECRETS = ['amel@b.tn', '98 12 34 56', ID, 'refresh-token-value', 'Chantier X', '120500', 'motdepasse', 'secret-bff'];
const leaks = (value: unknown) => SECRETS.filter((secret) => JSON.stringify(value).includes(secret));

class Taken extends DomainException {
  readonly kind = 'conflict' as const;
}
class Amount {
  @IsInt()
  amount!: number;
}

@Controller()
class Routes {
  @Post('boom/:id')
  boom(@Param('id') id: string): never {
    throw new Error(`Failed for ${id}: amel@b.tn, 98 12 34 56, Chantier X`);
  }

  @Post('prisma')
  prisma(): never {
    // As Prisma's own: its class and its name.
    throw Object.assign(new (class PrismaClientKnownRequestError extends Error {})('Unique constraint: Key (name)=(Chantier X)'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      meta: { modelName: 'Worksite' },
    });
  }

  @Post('validated')
  validated(@Body() _body: Amount): string {
    return 'ok';
  }

  @Get('throttled')
  throttled(): never {
    throw new ThrottlerException();
  }

  @Get('taken')
  taken(): never {
    throw new Taken('taken');
  }
}

@Module({ controllers: [Routes] })
class TestModule {}

describe('error reports, end to end', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    Sentry.init({
      ...errorTrackingOptions({ SENTRY_DSN: 'https://key@o0.ingest.de.sentry.io/1', RENDER_GIT_COMMIT: 'abc1234', SENTRY_ENVIRONMENT: 'test' })!,
      transport: () => ({
        send: async (envelope) => {
          sent.push(envelope as unknown as Envelope);
          return {};
        },
        flush: async () => true,
      }),
    });
    const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    app.useGlobalFilters(new ReportingExceptionFilter(app.getHttpAdapter()));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await Sentry.close();
  });

  beforeEach(() => {
    sent.length = 0;
  });

  const call = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await app.inject({
      method,
      url,
      ...(payload ? { payload } : {}),
      headers: { authorization: 'Bearer secret-bff', cookie: 'chantia_refresh=refresh-token-value', 'x-chantia-bff': 'secret-bff', 'user-agent': 'okhttp/4' },
    });
    await Sentry.flush(2_000);
    return response.statusCode;
  };

  it('reports a 500 once, by its route as declared, with the release — and nothing of the request', async () => {
    expect(await call('POST', `/boom/${ID}?token=refresh-token-value`, { password: 'motdepasse', amount: 120500 })).toBe(500);

    const [event, ...more] = events();
    expect(more).toEqual([]);
    expect(event).toMatchObject({
      release: 'abc1234',
      environment: 'test',
      transaction: 'POST /boom/:id',
      request: { method: 'POST', url: '/boom/:id' },
      tags: { status: 500 },
    });
    expect((event!.exception as { values: { value: string }[] }).values.at(-1)!.value).toBe('Failed for [id]: [email], [tel], Chantier X');
    expect(leaks({ ...event, exception: undefined })).toEqual([]);
    expect(event).not.toHaveProperty('breadcrumbs');
    expect(event).not.toHaveProperty('user');
    expect(event).not.toHaveProperty('extra');
  });

  it('says of a Prisma error its code and model only', async () => {
    expect(await call('POST', '/prisma')).toBe(500);
    expect((events()[0]!.exception as { values: { type: string; value: string }[] }).values.at(-1)).toMatchObject({
      type: 'PrismaClientKnownRequestError',
      value: 'P2002 Worksite',
    });
    expect(leaks(events())).toEqual([]);
  });

  it('sends nothing for an answer of 4xx: the validation’s 400, the throttler’s 429, a refusal, a 404', async () => {
    expect(await call('POST', '/validated', { amount: 'many' })).toBe(400);
    expect(await call('GET', '/throttled')).toBe(429);
    expect(await call('GET', '/taken')).toBe(409);
    expect(await call('GET', '/nowhere')).toBe(404);
    expect(events()).toEqual([]);
  });

  it('reports a background task’s failure with its name', async () => {
    reportError(new Error('purge failed for amel@b.tn'), 'daily-purge');
    await Sentry.flush(2_000);
    const [event] = events();
    expect(event).toMatchObject({ tags: { task: 'daily-purge' } });
    expect(leaks(event)).toEqual([]);
  });
});
