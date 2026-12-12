import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BASE_PROFILES, Permission, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TENANT_PRISMA } from '../../src/app/shared/prisma/tenant-prisma.client';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { CreateWorksiteHandler } from '../../src/app/worksite/application/commands/create-worksite.handler';
import { WORKSITE_REPOSITORY_PORT } from '../../src/app/worksite/domain/ports/worksite-repository.port';
import { WorksiteRepository } from '../../src/app/worksite/infrastructure/repositories/worksite.repository';
import { WorksiteController } from '../../src/app/worksite/presentation/controllers/worksite.controller';
import { RegisterCommand } from '../../src/identity/application/commands/register.command';
import { RegisterHandler } from '../../src/identity/application/commands/register.handler';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { OrganizationRepository } from '../../src/identity/infrastructure/repositories/organization.repository';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness, STRONG_PASSWORD } from './harness';

const SECRET = 'test-only-secret-for-the-register-owner-spec-7c21';
const ISSUER = 'chantia-identity';

/** A company signed up on its own is born with its base profiles, and its owner holds the administrator's. */
describe('signing up a company', () => {
  const h = harness();
  let app: NestFastifyApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
        JwtModule.register({}),
      ],
      controllers: [WorksiteController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: TENANT_PRISMA, useValue: h.prisma },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: WORKSITE_REPOSITORY_PORT, useValue: new WorksiteRepository(h.prisma) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        CreateWorksiteHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(validationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  const register = new RegisterHandler(
    new OrganizationRepository(new IdentityPrismaService(h.prisma, h.tenant), h.access),
    h.users,
    { hash: async () => 'scrypt$int' } as never,
    { issueFor: async (owner: User) => ({ owner }) } as never,
    { getOrThrow: () => ({ allowSelfRegistration: true, minPasswordLength: 12 }) } as never,
  );

  it('gives the owner the administrator’s profile on every worksite — enough to create the first one', async () => {
    const email = `${randomUUID()}@int.test`;
    const { owner } = (await register.execute(
      new RegisterCommand({ email, password: STRONG_PASSWORD, firstName: 'Hela', lastName: 'Gharbi', organizationName: `Société ${randomUUID().slice(0, 6)}` }, null),
    )) as unknown as { owner: User };

    const profiles = await h.base.accessProfile.findMany({ where: { organizationId: owner.organizationId }, select: { baseKey: true, presetKey: true, isAdmin: true } });
    expect(profiles.filter((profile) => profile.baseKey !== null).map((profile) => profile.baseKey).sort()).toEqual(BASE_PROFILES.map((profile) => profile.key).sort());
    expect(profiles.filter((profile) => profile.presetKey !== null)).toHaveLength(1);
    const access = await h.base.userAccess.findMany({ where: { userId: owner.id }, include: { profile: { select: { isAdmin: true } } } });
    expect(access.map((one) => ({ admin: one.profile.isAdmin, all: one.allWorksites }))).toEqual([{ admin: true, all: true }]);
    const grant = await h.access.grantFor(owner.id);
    expect(grant.accesses[0]?.permissions).toContain(Permission.WORKSITE_MANAGE);

    const token = await jwt.signAsync({ sub: owner.id, org: owner.organizationId, role: UserRole.ADMIN, email }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 });
    const created = await app.inject({ method: 'POST', url: '/worksites', headers: { authorization: `Bearer ${token}` }, payload: { code: 'RN-1', name: 'Premier chantier' } });
    expect(created.statusCode).toBe(201);
  });

  it('signs up with any drawn address — one whose digits read « asse » too', async () => {
    const read = STRONG_PASSWORD.toLowerCase();
    const runs = Array.from({ length: read.length - 3 }, (_, at) => read.slice(at, at + 4));
    // What a UUID's characters read as: a to f, and the digits, some of them as letters.
    expect(runs.filter((run) => /^[a-f0-9oistb!@$]+$/.test(run))).toEqual([]);
    const drawn = randomUUID().split('-');
    const email = `${[drawn[0], 'a553', ...drawn.slice(2)].join('-')}@int.test`;
    const signed = register.execute(new RegisterCommand({ email, password: STRONG_PASSWORD, firstName: 'Hela', lastName: 'Gharbi', organizationName: `Société ${randomUUID().slice(0, 6)}` }, null));
    await expect(signed).resolves.toBeDefined();
  });

  it('writes no company when its profiles cannot be written — one transaction, or nothing', async () => {
    const failing = new OrganizationRepository(new IdentityPrismaService(h.prisma, h.tenant), {
      fromRole: async () => {
        throw new Error('profiles refused');
      },
    } as never);
    const refused = new RegisterHandler(
      failing,
      h.users,
      { hash: async () => 'scrypt$int' } as never,
      { issueFor: async (owner: User) => ({ owner }) } as never,
      { getOrThrow: () => ({ allowSelfRegistration: true, minPasswordLength: 12 }) } as never,
    );
    const name = `Société ${randomUUID().slice(0, 6)}`;
    await expect(
      refused.execute(new RegisterCommand({ email: `${randomUUID()}@int.test`, password: STRONG_PASSWORD, firstName: 'Hela', lastName: 'Gharbi', organizationName: name }, null)),
    ).rejects.toThrow('profiles refused');
    expect(await h.base.organization.count({ where: { name } })).toBe(0);
  });
});
