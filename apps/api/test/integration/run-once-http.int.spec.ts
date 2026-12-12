import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ISupplier, SEND_ERRORS, SEND_ID_HEADER, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { ResendModule } from '../../src/app/shared/resend';
import { SEND_LIMITS } from '../../src/app/shared/resend/send-marks';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { CreateSupplierHandler, DeleteSupplierHandler, UpdateSupplierHandler } from '../../src/app/supplier/application/commands/supplier.handlers';
import { GetSupplierByIdHandler, GetSuppliersHandler } from '../../src/app/supplier/application/queries/supplier.queries';
import { Supplier } from '../../src/app/supplier/domain/entities/supplier.entity';
import { SupplierTaxIdTakenException } from '../../src/app/supplier/domain/exceptions/supplier.exceptions';
import { SUPPLIER_REPOSITORY_PORT } from '../../src/app/supplier/domain/ports/supplier-repository.port';
import { SupplierRepository } from '../../src/app/supplier/infrastructure/repositories/supplier.repository';
import { SupplierController } from '../../src/app/supplier/presentation/controllers/supplier.controller';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-run-once-spec-51fd';
const ISSUER = 'chantia-identity';

/** A creation with no key of its own, sent once and arrived several times: a browser whose connection was cut sends it again (docs/06 §8 quater). */
describe('a creation that arrives again for one sending, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();
  /** What goes wrong around the writing, when a test says so. */
  const around: { before?: () => Promise<void>; after?: () => Promise<void> } = {};

  class Suppliers extends SupplierRepository {
    override async save(supplier: Supplier): Promise<Supplier> {
      await around.before?.();
      const saved = await super.save(supplier);
      await around.after?.();
      return saved;
    }
  }

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ResendModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [SupplierController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: SUPPLIER_REPOSITORY_PORT, useValue: new Suppliers(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        CreateSupplierHandler,
        UpdateSupplierHandler,
        DeleteSupplierHandler,
        GetSuppliersHandler,
        GetSupplierByIdHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
    app.useGlobalPipes(validationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  beforeEach(() => {
    delete around.before;
    delete around.after;
  });
  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company and two administrators of it. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
    const [one, two] = await Promise.all(
      accounts.map(({ id }) => jwt.signAsync({ sub: id, org: organizationId, role: UserRole.ADMIN, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 })),
    );
    const listed = async () => ((await app.inject({ method: 'GET', url: '/suppliers', headers: { authorization: `Bearer ${one}` } })).json() as { items: ISupplier[] }).items;
    return { organizationId, accountId: accounts[0]!.id, one: one!, two: two!, listed };
  }
  const send = (token: string, payload: unknown, sendId?: string, url = '/suppliers') =>
    app.inject({
      method: 'POST',
      url,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(sendId === undefined ? {} : { [SEND_ID_HEADER]: sendId }) },
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });
  type Reply = Awaited<ReturnType<typeof send>>;
  const answered = (replies: PromiseSettledResult<Reply>[]) => replies.map((reply) => (reply as PromiseFulfilledResult<Reply>).value);
  /** The status, or the code of a refusal of this net. */
  const said = (reply: Reply): number | string => (reply.statusCode === 409 ? (reply.json() as { errors: { code: string }[] }).errors[0]!.code : reply.statusCode);
  const QUARRY = { name: 'Carrière Ben Arous', phone: '+216 71 123 456' };
  const { alreadyRecorded, maybeRecorded, keyReused } = SEND_ERRORS;

  it('writes one row when one press arrives five times — together, or a few milliseconds apart — and gives no data to the others', async () => {
    const c = await aCompany();
    for (let round = 1; round <= ROUNDS; round += 1) {
      const sendId = randomUUID();
      const apart = round % 2 === 0 ? 0 : 3;
      const replies = answered(
        await atOnce(
          [0, 1, 2, 3, 4].map((place) => async () => {
            await new Promise((resolve) => setTimeout(resolve, place * apart));
            return send(c.one, QUARRY, sendId);
          }),
        ),
      );
      expect(replies.map(said).map(String).sort()).toEqual(['201', ...Array<string>(4).fill(alreadyRecorded)].sort());
      const written = replies.find((reply) => reply.statusCode === 201)!.json() as ISupplier;
      for (const reply of replies.filter((one) => one.statusCode === 409)) {
        expect(reply.json()).toEqual({
          statusCode: 409,
          error: 'Conflict',
          message: 'This request was already recorded',
          errors: [{ field: 'request', code: alreadyRecorded, message: 'This request was already recorded' }],
        });
        expect(reply.body).not.toContain(written.id);
      }
      expect(await c.listed()).toHaveLength(round);
    }
  });

  it('refused first, then accepted: the five run one at a time, and one row is written', async () => {
    const c = await aCompany();
    let running = 0;
    let most = 0;
    let tries = 0;
    // The first is refused once all have arrived: what refused it is gone for the next.
    around.before = async () => {
      running += 1;
      most = Math.max(most, running);
      tries += 1;
      const first = tries === 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      running -= 1;
      if (first) {
        throw new SupplierTaxIdTakenException();
      }
    };
    const sendId = randomUUID();
    const replies = answered(await atOnce([1, 2, 3, 4, 5].map(() => () => send(c.one, QUARRY, sendId))));
    expect(replies.filter((reply) => reply.statusCode === 201)).toHaveLength(1);
    expect(replies.filter((reply) => said(reply) === alreadyRecorded)).toHaveLength(3);
    expect([tries, most]).toEqual([2, 1]);
    expect(await c.listed()).toHaveLength(1);
  });

  it('a 4xx leaves no mark: the same sending, then valid, is accepted', async () => {
    const c = await aCompany();
    const sendId = randomUUID();
    expect((await send(c.one, { name: '' }, sendId)).statusCode).toBe(400);
    expect((await send(c.one, QUARRY, sendId)).statusCode).toBe(201);
    expect(await c.listed()).toHaveLength(1);
  });

  it('failed after the writing: never run again, said as it is — perhaps recorded', async () => {
    const c = await aCompany();
    const sendId = randomUUID();
    around.after = async () => {
      throw new Error('cut');
    };
    expect((await send(c.one, QUARRY, sendId)).statusCode).toBe(500);
    delete around.after;
    expect(said(await send(c.one, QUARRY, sendId))).toBe(maybeRecorded);
    expect(await c.listed()).toHaveLength(1);
  });

  it('refuses another content or another address under the id, and runs nothing', async () => {
    const c = await aCompany();
    const sendId = randomUUID();
    await send(c.one, QUARRY, sendId);
    expect(said(await send(c.one, { ...QUARRY, name: 'Autre' }, sendId))).toBe(keyReused);
    expect(said(await send(c.one, QUARRY, sendId, '/suppliers?x=1'))).toBe(keyReused);
    // The same id in capitals is the same id.
    expect(said(await send(c.one, QUARRY, sendId.toUpperCase()))).toBe(alreadyRecorded);
    expect(await c.listed()).toHaveLength(1);
  });

  it('keeps each account to itself, in one company or in two', async () => {
    const [mine, theirs] = [await aCompany(), await aCompany()];
    const sendId = randomUUID();
    for (const token of [mine.one, mine.two, theirs.one]) {
      expect((await send(token, QUARRY, sendId)).statusCode).toBe(201);
    }
    expect([(await mine.listed()).length, (await theirs.listed()).length]).toEqual([2, 1]);
  });

  it('without the header, or with one that is no UUID: each sending runs, as before', async () => {
    const c = await aCompany();
    for (const sendId of [undefined, undefined, 'abc', 'abc', '00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000']) {
      expect((await send(c.one, QUARRY, sendId)).statusCode).toBe(201);
    }
    expect(await c.listed()).toHaveLength(6);
  });

  it('an account past its share still writes, unprotected, and takes nothing from another', async () => {
    const c = await aCompany();
    for (let n = 0; n < SEND_LIMITS.perAccount; n += 1) {
      await send(c.one, QUARRY, randomUUID());
    }
    const beyond = randomUUID();
    expect([said(await send(c.one, QUARRY, beyond)), said(await send(c.one, QUARRY, beyond))]).toEqual([201, 201]);
    const other = randomUUID();
    expect([said(await send(c.two, QUARRY, other)), said(await send(c.two, QUARRY, other))]).toEqual([201, alreadyRecorded]);
  });

  it('changes nothing to how a body nested very deep is answered', async () => {
    const c = await aCompany();
    const deep = `{"name":${'['.repeat(200_000)}${']'.repeat(200_000)}}`;
    const [bare, marked] = [await send(c.one, deep), await send(c.one, deep, randomUUID())];
    expect(marked.statusCode).toBe(bare.statusCode);
  });

  it('leaves every other route as it was, the header sent or not', async () => {
    const c = await aCompany();
    const { id } = (await send(c.one, QUARRY)).json() as ISupplier;
    const sendId = randomUUID();
    const rename = () =>
      app.inject({ method: 'PATCH', url: `/suppliers/${id}`, headers: { authorization: `Bearer ${c.one}`, [SEND_ID_HEADER]: sendId }, payload: { name: 'Renommée' } });
    expect([(await rename()).statusCode, (await rename()).statusCode]).toEqual([200, 200]);
  });

  it('checks the account before the mark: disabled since, 401', async () => {
    const c = await aCompany();
    const sendId = randomUUID();
    expect((await send(c.one, QUARRY, sendId)).statusCode).toBe(201);
    await h.base.user.update({ where: { id: c.accountId }, data: { active: false } });
    h.access.changed();
    expect((await send(c.one, QUARRY, sendId)).statusCode).toBe(401);
  });
});
