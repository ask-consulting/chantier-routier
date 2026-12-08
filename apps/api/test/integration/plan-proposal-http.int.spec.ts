import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, PLAN_EDIT_ERRORS, PLAN_PROPOSAL_ERRORS, PLAN_PROPOSAL_LIMITS, UserRole, type IPlanProposal, type IPlanProposalInput, type IWorksitePlan } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { PLAN_PROPOSAL_HANDLERS } from '../../src/app/planning/application/plan-proposal.handlers';
import { GetWorksitePlanHandler } from '../../src/app/planning/application/worksite-plan.handlers';
import { WORKSITE_PLAN_REPOSITORY_PORT } from '../../src/app/planning/domain/ports/worksite-plan-repository.port';
import { WorksitePlanRepository } from '../../src/app/planning/infrastructure/repositories/worksite-plan.repository';
import { PLAN_PROPOSAL_PORT } from '../../src/app/planning/domain/ports/plan-proposal.port';
import { PlanProposalRepository } from '../../src/app/planning/infrastructure/repositories/plan-proposal.repository';
import { WorksitePlanController } from '../../src/app/planning/presentation/controllers/worksite-plan.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { routeBodyLimits } from '../../src/app/shared/presentation/route-body-limits';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { atOnce, harness, ROUNDS } from './harness';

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
        { provide: WORKSITE_PLAN_REPOSITORY_PORT, useValue: new WorksitePlanRepository(h.prisma) },
        GetWorksitePlanHandler,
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
    routeBodyLimits(app.getHttpAdapter().getInstance());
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
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }, { role: UserRole.WORKER }, { role: UserRole.WORKER }]);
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
    return {
      organizationId,
      first,
      second,
      items,
      manager: await holding(1, [Permission.WORKSITE_MANAGE, Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE]),
      reader: await holding(2, []),
      // The planning's right without the schedule's.
      planner: await holding(3, [Permission.WORKSITE_MANAGE]),
    };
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

  const create = (token: string, worksiteId: string, payload: object) =>
    app.inject({ method: 'POST', url: `/worksites/${worksiteId}/plan/from-proposal`, headers: { authorization: `Bearer ${token}` }, payload });
  /** The proposal as the screen sends it back: keys, labels, items — nothing shown only. */
  const asSent = (proposal: IPlanProposal): IPlanProposalInput => ({
    contractVersion: proposal.contractVersion,
    phases: proposal.phases.map((phase) => ({ key: phase.key, label: phase.label, tasks: phase.tasks.map(({ key, contractItemId, label }) => ({ key, contractItemId, label })) })),
  });
  const proposed = async (token: string, worksiteId: string) => asSent((await proposal(token, worksiteId)).json() as IPlanProposal);
  const errorsOf = (reply: { json: () => unknown }) => (reply.json() as { errors: { code: string; params?: object }[] }).errors.map(({ code, params }) => ({ code, ...(params ? { params } : {}) }));

  it('creates the planning proposed in one go — phases, tasks, each linked with its whole quantity — and only once', async () => {
    const c = await aCompany();
    const sent = await proposed(c.manager, c.first.id);
    const reply = await create(c.manager, c.first.id, sent);
    expect(reply.statusCode).toBe(201);
    const tree = (reply.json() as IWorksitePlan).tasks;
    expect(tree.map((phase) => [phase.level, phase.label, phase.children.map((task) => [task.level, task.label, task.progressFromQuantities])])).toEqual([
      ['phase', 'Chaussée', [['task', 'Ouverture de forme', true], ['task', 'Couche de base en TV 0/20', true]]],
      ['phase', 'Trottoirs', [['task', 'Bordures de trottoirs T2', true]]],
      ['phase', 'Travaux', [['task', 'Radier en béton armé', true]]],
    ]);
    const links = await h.base.taskContractItem.findMany({ where: { contractItemId: { in: [c.items.kerbs.id, c.items.asphalt.id] } } });
    expect(links.map((link) => link.plannedQuantity.toNumber())).toEqual([1350.5]);

    const again = await create(c.manager, c.first.id, sent);
    expect(again.statusCode).toBe(409);
    expect(errorsOf(again)).toEqual([{ code: PLAN_PROPOSAL_ERRORS.planExists }]);
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(7);
  });

  it('creates it as the person left it: renamed, moved, a task removed, a phase added, an empty one left out', async () => {
    const c = await aCompany();
    const sent = await proposed(c.manager, c.first.id);
    const [road, walks, other] = sent.phases;
    const reply = await create(c.manager, c.first.id, {
      contractVersion: sent.contractVersion,
      phases: [
        { key: 'new:a', label: ' Installation ', tasks: [other!.tasks[0]!] },
        { ...road!, label: 'طريق', tasks: [road!.tasks[1]!, { ...walks!.tasks[0]!, label: 'Bordures T2 posées' }] },
        { key: 'new:b', label: 'Vide', tasks: [] },
      ],
    });
    expect(reply.statusCode).toBe(201);
    const tree = (reply.json() as IWorksitePlan).tasks;
    expect(tree.map((phase) => [phase.label, phase.children.map((task) => task.label)])).toEqual([
      ['Installation', ['Radier en béton armé']],
      ['طريق', ['Couche de base en TV 0/20', 'Bordures T2 posées']],
    ]);
    expect(await h.base.taskContractItem.count({ where: { contractItemId: c.items.opening.id } })).toBe(0);
  });

  it('proposes and creates a phase per chapter when the schedule has some; an item moved to another chapter since answers 409 (docs/28)', async () => {
    const c = await aCompany();
    const chapter = (number: string, label: string, position: number) =>
      h.base.contractSection.create({ data: { organizationId: c.organizationId, worksiteId: c.first.id, number, label, position } });
    const [roads, walks] = [await chapter('A', 'Construction des chaussées', 2), await chapter('B', 'Construction de trottoirs', 1)];
    const under = (ids: string[], sectionId: string) => h.base.contractItem.updateMany({ where: { id: { in: ids } }, data: { sectionId } });
    await under([c.items.opening.id, c.items.base.id, c.items.asphalt.id], roads.id);
    await under([c.items.kerbs.id], walks.id);

    const body = (await proposal(c.manager, c.first.id)).json() as IPlanProposal;
    expect(body.phases.map(({ key, label, tasks }) => [key, label, tasks.map((task) => task.number)])).toEqual([
      [`section:${walks.id}`, 'B · Construction de trottoirs', ['B-1']],
      [`section:${roads.id}`, 'A · Construction des chaussées', ['A-1', 'A-2']],
      ['family:other', 'Travaux', ['C-1']],
    ]);

    // Moved to another chapter since it was read: the proposal is no longer the schedule's.
    const sent = asSent(body);
    await under([c.items.base.id], walks.id);
    const stale = await create(c.manager, c.first.id, sent);
    expect(stale.statusCode).toBe(409);
    expect(errorsOf(stale)).toEqual([{ code: PLAN_PROPOSAL_ERRORS.contractChanged }]);

    const reply = await create(c.manager, c.first.id, await proposed(c.manager, c.first.id));
    expect(reply.statusCode).toBe(201);
    expect((reply.json() as IWorksitePlan).tasks.map((phase) => [phase.label, phase.children.map((task) => task.label)])).toEqual([
      ['B · Construction de trottoirs', ['Bordures de trottoirs T2', 'Couche de base en TV 0/20']],
      ['A · Construction des chaussées', ['Ouverture de forme']],
      ['Travaux', ['Radier en béton armé']],
    ]);
    // Another company's proposal, valid but for its first phase's key.
    const other = await aCompany();
    const theirs = await proposed(other.manager, other.first.id);
    const keyed = (key: string, label: string) => ({ ...theirs, phases: theirs.phases.map((phase, index) => (index === 0 ? { ...phase, key, label } : phase)) });
    // A chapter's key that is no id: refused as a body malformed, nothing written.
    const malformed = await create(other.manager, other.first.id, keyed('section:A', 'A'));
    expect(malformed.statusCode).toBe(400);
    expect(await h.base.worksiteTask.count({ where: { worksiteId: other.first.id } })).toBe(0);

    // A chapter's id of this company, sent by the other: a key only names — created with its own label, this company untouched.
    const before = {
      sections: await h.base.contractSection.findMany({ where: { worksiteId: c.first.id }, orderBy: { id: 'asc' } }),
      items: await h.base.contractItem.findMany({ where: { worksiteId: c.first.id }, select: { id: true, sectionId: true, updatedAt: true }, orderBy: { id: 'asc' } }),
      tasks: await h.base.worksiteTask.findMany({ where: { worksiteId: c.first.id }, select: { id: true, label: true }, orderBy: { id: 'asc' } }),
    };
    const borrowed = await create(other.manager, other.first.id, keyed(`section:${roads.id}`, 'Chaussée'));
    expect(borrowed.statusCode).toBe(201);
    expect((borrowed.json() as IWorksitePlan).tasks[0]!.label).toBe('Chaussée');
    expect({
      sections: await h.base.contractSection.findMany({ where: { worksiteId: c.first.id }, orderBy: { id: 'asc' } }),
      items: await h.base.contractItem.findMany({ where: { worksiteId: c.first.id }, select: { id: true, sectionId: true, updatedAt: true }, orderBy: { id: 'asc' } }),
      tasks: await h.base.worksiteTask.findMany({ where: { worksiteId: c.first.id }, select: { id: true, label: true }, orderBy: { id: 'asc' } }),
    }).toEqual(before);
  });

  it('names the line it refuses by its key, and writes nothing', async () => {
    const c = await aCompany();
    const sent = await proposed(c.manager, c.first.id);
    const skipped = { key: c.items.asphalt.id, contractItemId: c.items.asphalt.id, label: 'Enrobé' };
    const removed = { key: c.items.removed.id, contractItemId: c.items.removed.id, label: 'Gabion' };
    const elsewhere = { key: c.items.elsewhere.id, contractItemId: c.items.elsewhere.id, label: 'Signalisation' };
    const other = await aCompany();
    const otherCompany = { key: other.items.kerbs.id, contractItemId: other.items.kerbs.id, label: 'Bordures' };
    for (const extra of [skipped, removed, elsewhere, otherCompany]) {
      const reply = await create(c.manager, c.first.id, { ...sent, phases: [...sent.phases, { key: 'new:x', label: 'Plus', tasks: [extra] }] });
      expect(reply.statusCode).toBe(400);
      expect(errorsOf(reply)).toEqual([{ code: PLAN_PROPOSAL_ERRORS.unknownItem, params: { key: extra.key } }]);
    }
    const unnamed = await create(c.manager, c.first.id, { ...sent, phases: [{ ...sent.phases[0]!, label: 'A\u202E' }] });
    expect(errorsOf(unnamed)).toEqual([{ code: PLAN_PROPOSAL_ERRORS.labelInvalid, params: { key: 'family:roadway' } }]);
    const shape = await create(c.manager, c.first.id, { ...sent, phases: [{ key: 'p', label: 'P', tasks: [{ key: 'x', contractItemId: 'not-a-uuid', label: 'X' }] }] });
    expect(shape.statusCode).toBe(400);
    // A phase's key the contract does not know: refused as a body malformed, never sent back raw.
    const strange = await create(c.manager, c.first.id, { ...sent, phases: [{ ...sent.phases[0]!, key: `x:${'k'.repeat(900)}` }] });
    expect(strange.statusCode).toBe(400);
    expect(strange.body).not.toContain('k'.repeat(100));
    expect(await h.base.worksiteTask.count({ where: { worksiteId: { in: [c.first.id, other.first.id] } } })).toBe(0);
    expect(await h.base.taskContractItem.count({ where: { contractItemId: other.items.kerbs.id } })).toBe(0);
  });

  it('refuses a proposal computed on a schedule changed since, and a completed worksite — 409, nothing written', async () => {
    const c = await aCompany();
    const sent = await proposed(c.manager, c.first.id);
    await h.base.contractItem.update({ where: { id: c.items.kerbs.id }, data: { label: 'Bordures T3' } });
    const changed = await create(c.manager, c.first.id, sent);
    expect(changed.statusCode).toBe(409);
    expect(errorsOf(changed)).toEqual([{ code: PLAN_PROPOSAL_ERRORS.contractChanged }]);

    const fresh = await proposed(c.manager, c.first.id);
    await h.base.worksite.update({ where: { id: c.first.id }, data: { status: 'completed' } });
    const closed = await create(c.manager, c.first.id, fresh);
    expect(closed.statusCode).toBe(409);
    expect(errorsOf(closed)).toEqual([{ code: PLAN_EDIT_ERRORS.worksiteCompleted }]);
    expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(0);
  });

  it('reads a proposal past 1 MiB to its own limit: too many lines is said, not 413', async () => {
    const c = await aCompany();
    const sent = await proposed(c.manager, c.first.id);
    const task = sent.phases[0]!.tasks[0]!;
    const tasks = Array.from({ length: PLAN_PROPOSAL_LIMITS.tasks + 1 }, () => ({ ...task, label: 'ط'.repeat(300) }));
    const payload = JSON.stringify({ contractVersion: sent.contractVersion, phases: [{ key: 'family:roadway', label: 'Chaussée', tasks }] });
    expect(Buffer.byteLength(payload)).toBeGreaterThan(1024 * 1024);
    const reply = await app.inject({ method: 'POST', url: `/worksites/${c.first.id}/plan/from-proposal`, headers: { authorization: `Bearer ${c.manager}`, 'content-type': 'application/json' }, payload });
    expect(reply.statusCode).toBe(400);
    expect(errorsOf(reply)).toEqual([{ code: PLAN_PROPOSAL_ERRORS.tooManyLines }]);
  });

  it('creates one planning of two validations sent at once', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const c = await aCompany();
      const sent = await proposed(c.manager, c.first.id);
      const answers = await atOnce([() => create(c.manager, c.first.id, sent), () => create(c.manager, c.first.id, sent)]);
      expect(answers.map((answer) => (answer.status === 'fulfilled' ? answer.value.statusCode : 0)).sort()).toEqual([201, 409]);
      expect(await h.base.worksiteTask.count({ where: { worksiteId: c.first.id } })).toBe(7);
    }
  });

  it('wants the schedule’s rights besides the planning’s, to propose as to create — and answers a worksite out of reach as an unknown one', async () => {
    const c = await aCompany();
    const sent = await proposed(c.manager, c.first.id);
    expect((await proposal(c.planner, c.first.id)).statusCode).toBe(403);
    expect((await create(c.planner, c.first.id, sent)).statusCode).toBe(403);
    expect((await create(c.reader, c.first.id, sent)).statusCode).toBe(403);
    expect((await create(c.manager, c.second.id, sent)).statusCode).toBe(404);
    expect(await h.base.worksiteTask.count({ where: { worksiteId: { in: [c.first.id, c.second.id] } } })).toBe(0);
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
