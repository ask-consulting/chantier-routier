import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExternalRole, MeasurementStatus, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import {
  GetMeasurementStatementHandler,
  GetMeasurementStatementsHandler,
  ReturnMeasurementStatementHandler,
  SignMeasurementStatementHandler,
} from '../../src/app/measurement/application/measurement.handlers';
import { MEASUREMENT_PORT } from '../../src/app/measurement/domain/measurement.port';
import { MeasurementRepository } from '../../src/app/measurement/infrastructure/measurement.repository';
import { MeasurementController } from '../../src/app/measurement/presentation/measurement.controller';
import { ACCOUNT_DIRECTORY } from '../../src/app/shared/accounts/account-directory.port';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaAccountDirectory } from '../../src/identity/infrastructure/repositories/account-directory';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-measurement-http-spec-7c2e';
const ISSUER = 'chantia-identity';

/**
 * The engineer's routes through HTTP: the real guards in their order, the
 * real repositories on a real database, the real error filter. What an
 * outside party of another worksite, or of another company, gets — and what
 * a draft looks like from outside: exactly what nothing at all looks like.
 */
describe('the engineer’s routes, through HTTP (4b)', () => {
  const h = harness();
  const statements = new MeasurementRepository(h.prisma);
  let app: NestFastifyApplication;
  const jwt = new JwtService();

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [MeasurementController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: MEASUREMENT_PORT, useValue: statements },
        { provide: ACCOUNT_DIRECTORY, useValue: new PrismaAccountDirectory(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        GetMeasurementStatementsHandler,
        GetMeasurementStatementHandler,
        ReturnMeasurementStatementHandler,
        SignMeasurementStatementHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // As main.ts: the body's rules are the DTO's.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company, two worksites with one item each, and a statement on each: submitted on the first, a draft on the second. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const writer = { id: accounts[0]!.id, label: 'Amel Ben Salah' };
    const site = async (name: string) => {
      const worksite = await h.base.worksite.create({
        data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
      });
      const item = await h.base.contractItem.create({
        data: { organizationId, worksiteId: worksite.id, number: '3.1', label: 'Couche de base', unit: 'm3', unitPrice: 1n, contractQuantity: 100, position: 1 },
      });
      return { worksite, item };
    };
    const [first, second] = [await site('RN7'), await site('RN8')];
    const as = <T>(work: () => Promise<T>) => h.as(organizationId, work);
    const drawn = await as(() => statements.create(organizationId, first.worksite.id, '2026-11-15', writer));
    const adjusted = await as(() =>
      statements.adjustLine(organizationId, drawn.id, first.item.id, { version: drawn.version, quantity: 12, note: 'métré contradictoire' }),
    );
    const submitted = await as(() => statements.submit(organizationId, drawn.id, adjusted.version));
    const draft = await as(() => statements.create(organizationId, second.worksite.id, '2026-11-15', writer));
    return { organizationId, first, second, submitted, draft };
  }

  /** An engineer of that company, holding the maître d’œuvre's profile on the worksites given — and a token for them. */
  async function anEngineer(organizationId: string, worksiteIds: string[]) {
    const account = await h.as(organizationId, () =>
      h.users.save(
        User.create({
          id: randomUUID(),
          organizationId,
          email: `${randomUUID().slice(0, 8)}@moe.int.test`,
          passwordHash: 'scrypt$test',
          firstName: 'Nadia',
          lastName: 'Gharbi',
          role: UserRole.WORKER,
          active: true,
          joinedAt: new Date(),
          externalRole: ExternalRole.ENGINEER,
        }),
      ),
    );
    const profile = await h.base.accessProfile.findFirstOrThrow({ where: { organizationId, presetKey: 'engineer' } });
    await h.base.userAccess.deleteMany({ where: { userId: account.id } });
    await h.base.userAccess.create({
      data: {
        organizationId,
        userId: account.id,
        profileId: profile.id,
        allWorksites: false,
        worksites: { create: worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) },
      },
    });
    h.access.changed();
    const token = await jwt.signAsync(
      { sub: account.id, org: organizationId, role: UserRole.WORKER, email: account.email },
      { secret: SECRET, issuer: ISSUER, expiresIn: 300 },
    );
    return { id: account.id, token };
  }

  const call = (token: string, method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });

  it('lets the engineer of the worksite refuse a submitted statement — and nobody of another worksite or company', async () => {
    const c = await aCompany();
    const elsewhere = await anEngineer(c.organizationId, [c.second.worksite.id]);
    const other = await aCompany();
    const stranger = await anEngineer(other.organizationId, [other.first.worksite.id, other.second.worksite.id]);
    const body = { version: c.submitted.version, reason: 'couche de base à remesurer' };

    // Another worksite of the same company: its statements are not there for them.
    const fromElsewhere = await call(elsewhere.token, 'POST', `/measurement-statements/${c.submitted.id}/refusal`, body);
    expect(fromElsewhere.statusCode).toBe(404);
    // Another company: not there either.
    const fromStranger = await call(stranger.token, 'POST', `/measurement-statements/${c.submitted.id}/refusal`, body);
    expect(fromStranger.statusCode).toBe(404);
    expect(await h.base.measurementStatement.findUniqueOrThrow({ where: { id: c.submitted.id } })).toMatchObject({
      status: MeasurementStatus.SUBMITTED,
      version: c.submitted.version,
      returnReason: null,
    });

    const engineer = await anEngineer(c.organizationId, [c.first.worksite.id]);
    const refused = await call(engineer.token, 'POST', `/measurement-statements/${c.submitted.id}/refusal`, body);
    expect(refused.statusCode).toBe(200);
    expect(refused.json()).toMatchObject({
      status: MeasurementStatus.DRAFT,
      returnReason: 'couche de base à remesurer',
      returnedByLabel: 'Nadia Gharbi',
      returnedByEngineer: true,
    });
    // The company's way back is not theirs.
    const takenBack = await call(engineer.token, 'POST', `/measurement-statements/${c.submitted.id}/return`, body);
    expect(takenBack.statusCode).toBe(403);
  });

  it('shows the engineer a signature on paper without why nor by whom the company recorded it — read one, listed, and in their own answers', async () => {
    const c = await aCompany();
    const engineer = await anEngineer(c.organizationId, [c.first.worksite.id]);
    const recorder = { id: (await h.base.measurementStatement.findUniqueOrThrow({ where: { id: c.submitted.id } })).createdById!, label: 'Hédi Mansour' };
    await h.as(c.organizationId, () =>
      statements.signOffline(c.organizationId, c.submitted.id, c.submitted.version, recorder, { signerName: 'Sami Trabelsi', reason: 'pas de réseau au bureau de contrôle' }),
    );
    const one = await call(engineer.token, 'GET', `/measurement-statements/${c.submitted.id}`);
    const list = await call(engineer.token, 'GET', `/worksites/${c.first.worksite.id}/measurement-statements`);
    for (const answer of [one, list]) {
      expect(answer.statusCode).toBe(200);
      expect(answer.body).not.toMatch(/réseau|Hédi/);
    }
    expect(one.json()).toMatchObject({ signatureMode: 'offline', signerName: 'Sami Trabelsi', signatureReason: null, recordedByLabel: null });

    // What the engineer does answers with the same shape.
    const d = await aCompany();
    const own = await anEngineer(d.organizationId, [d.first.worksite.id]);
    const refused = await call(own.token, 'POST', `/measurement-statements/${d.submitted.id}/refusal`, { version: d.submitted.version, reason: 'à remesurer' });
    expect(refused.json()).toMatchObject({ signatureReason: null, recordedByLabel: null });
    expect(Object.keys(refused.json()).sort()).toEqual(Object.keys(one.json()).sort());
  });

  it('answers a draft read from outside exactly as a statement that does not exist', async () => {
    const c = await aCompany();
    const engineer = await anEngineer(c.organizationId, [c.first.worksite.id, c.second.worksite.id]);
    const missing = randomUUID();

    const draft = await call(engineer.token, 'GET', `/measurement-statements/${c.draft.id}`);
    const nothing = await call(engineer.token, 'GET', `/measurement-statements/${missing}`);
    expect(draft.statusCode).toBe(404);
    expect(nothing.statusCode).toBe(404);
    expect(draft.body.replace(c.draft.id, '<id>')).toBe(nothing.body.replace(missing, '<id>'));
    expect(draft.headers['content-type']).toBe(nothing.headers['content-type']);

    // Its signature and its refusal too.
    // Each with a body its route takes: a body refused would answer 400 before any read.
    for (const [action, more] of [['signature', {}], ['refusal', { reason: 'non' }]] as const) {
      const onDraft = await call(engineer.token, 'POST', `/measurement-statements/${c.draft.id}/${action}`, { version: c.draft.version, ...more });
      const onNothing = await call(engineer.token, 'POST', `/measurement-statements/${missing}/${action}`, { version: 1, ...more });
      expect(onDraft.statusCode).toBe(404);
      expect(onDraft.body.replace(c.draft.id, '<id>')).toBe(onNothing.body.replace(missing, '<id>'));
    }

    // And the list leaves it out; what is listed shows none of the company's proposals.
    const list = await call(engineer.token, 'GET', `/worksites/${c.first.worksite.id}/measurement-statements`);
    expect(list.json().map((one: { id: string }) => one.id)).toEqual([c.submitted.id]);
    expect((await call(engineer.token, 'GET', `/worksites/${c.second.worksite.id}/measurement-statements`)).json()).toEqual([]);
    const read = (await call(engineer.token, 'GET', `/measurement-statements/${c.submitted.id}`)).json();
    expect(read.lines).toEqual([{ contractItemId: c.first.item.id, number: '3.1', label: 'Couche de base', unit: 'm3', quantity: 12, note: 'métré contradictoire' }]);
  });
});
