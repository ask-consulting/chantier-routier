import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, UserRole, type IPlanProposal } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { PLAN_PROPOSAL_HANDLERS } from '../../src/app/planning/application/plan-proposal.handlers';
import { PLAN_PROPOSAL_PORT } from '../../src/app/planning/domain/ports/plan-proposal.port';
import { PlanProposalRepository } from '../../src/app/planning/infrastructure/repositories/plan-proposal.repository';
import { WorksitePlanController } from '../../src/app/planning/presentation/controllers/worksite-plan.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-plan-proposal-spec-7c2e';
const ISSUER = 'chantia-identity';

/**
 * The planning proposed from a worksite's schedule (docs/28, step 1), through
 * HTTP with the real guards and Postgres: what it reads, what it leaves out,
 * and that it writes nothing.
 */
describe('the planning proposed from the schedule, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [WorksitePlanController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: PLAN_PROPOSAL_PORT, useValue: new PlanProposalRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        ...PLAN_PROPOSAL_HANDLERS,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A company with a worksite and its schedule; a manager and a reader of it; another worksite. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
    const site = (name: string) => h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name, status: 'in_progress' } });
    const [first, second] = [await site('Voiries'), await site('RN8')];
    let position = 0;
    const item = (worksiteId: string, number: string, label: string, quantity: number, over: { deletedAt?: Date } = {}) => {
      position += 1;
      return h.base.contractItem.create({ data: { organizationId, worksiteId, number, label, unit: 'm2', unitPrice: 12_000n, contractQuantity: quantity, position, ...over } });
    };
    const items = {
      opening: await item(first.id, 'A-1', 'Ouverture de forme', 4200),
      kerbs: await item(first.id, 'B-1', 'Bordures de trottoirs T2', 1350.5),
      base: await item(first.id, 'A-2', 'Couche de base en TV 0/20', 630),
      asphalt: await item(first.id, 'A-3', 'Couche de roulement en enrobé', 0),
      apron: await item(first.id, 'C-1', 'Radier en béton armé', 12),
      removed: await item(first.id, 'C-2', 'Gabion de protection', 30, { deletedAt: new Date() }),
      elsewhere: await item(second.id, '1', 'Signalisation verticale', 4),
    };
    const holding = async (index: number, permissions: Permission[]) => {
      const account = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions: [Permission.WORKSITE_READ, ...permissions] } });
      await h.base.userAccess.deleteMany({ where: { userId: account.id } });
      await h.base.userAccess.create({
        data: { organizationId, userId: account.id, profileId: profile.id, allWorksites: false, worksites: { create: [{ organizationId, worksiteId: first.id }] } },
      });
      h.access.changed();
      return jwt.signAsync({ sub: account.id, org: organizationId, role: UserRole.WORKER, email: `${account.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    };
    return { organizationId, first, second, items, manager: await holding(1, [Permission.WORKSITE_MANAGE]), reader: await holding(2, []) };
  }

  const proposal = (token: string, worksiteId: string) =>
    app.inject({ method: 'GET', url: `/worksites/${worksiteId}/plan/proposal`, headers: { authorization: `Bearer ${token}` } });

  it('proposes a phase per family, « Travaux » last, from the worksite’s current items — writing nothing', async () => {
    const c = await aCompany();
    const reply = await proposal(c.manager, c.first.id);
    expect(reply.statusCode).toBe(200);
    const body = reply.json() as IPlanProposal;
    expect(body.phases.map((phase) => [phase.key, phase.label, phase.tasks.map((task) => task.number)])).toEqual([
      ['family:roadway', 'Chaussée', ['A-1', 'A-2']],
      ['family:sidewalks', 'Trottoirs', ['B-1']],
      ['family:other', 'Travaux', ['C-1']],
    ]);
    expect(body.phases[1]!.tasks[0]).toEqual({ key: c.items.kerbs.id, contractItemId: c.items.kerbs.id, label: 'Bordures de trottoirs T2', number: 'B-1', unit: 'm2', quantity: 1350.5 });
    expect(body.skipped).toEqual([{ contractItemId: c.items.asphalt.id, number: 'A-3', label: 'Couche de roulement en enrobé', reason: 'zeroQuantity' }]);
    expect(JSON.stringify(body)).not.toContain('12000');
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(0);
  });

  it('gives the same version while the schedule stays, another once it changes', async () => {
    const c = await aCompany();
    const version = async () => ((await proposal(c.manager, c.first.id)).json() as IPlanProposal).contractVersion;
    const first = await version();
    expect(await version()).toBe(first);
    await h.base.contractItem.update({ where: { id: c.items.base.id }, data: { contractQuantity: 640 } });
    expect(await version()).not.toBe(first);
  });

  it('wants worksite:manage, and answers a worksite out of reach — another company’s, or one not held — as an unknown one', async () => {
    const c = await aCompany();
    expect((await proposal(c.reader, c.first.id)).statusCode).toBe(403);
    const other = await aCompany();
    for (const worksiteId of [other.first.id, c.second.id, randomUUID()]) {
      expect((await proposal(c.manager, worksiteId)).statusCode).toBe(404);
    }
  });

  it('proposes nothing from an empty schedule', async () => {
    const c = await aCompany();
    const empty = await h.base.worksite.create({ data: { organizationId: c.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'Vide', status: 'in_progress' } });
    const admin = await h.base.user.findFirstOrThrow({ where: { organizationId: c.organizationId, role: 'admin' } });
    const token = await jwt.signAsync({ sub: admin.id, org: c.organizationId, role: UserRole.ADMIN, email: `${admin.id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const reply = await proposal(token, empty.id);
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ phases: [], skipped: [] });
  });
});
