import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, Permission, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { GetStorageUsageHandler } from '../../src/app/files/application/storage-usage.handler';
import { FILE_REPOSITORY } from '../../src/app/files/domain/file.ports';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
import { StorageUsageController } from '../../src/app/files/presentation/storage-usage.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-storage-usage-spec-90b2';
const ISSUER = 'chantia-identity';
const LIMIT = 10 * MAX_FILE_BYTES;

describe('the space a company’s files take, through HTTP', () => {
  const h = harness();
  let app: NestFastifyApplication;
  const jwt = new JwtService();

  beforeAll(async () => {
    @Module({
      imports: [
        CqrsModule,
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER }, storage: { quotaBytes: LIMIT } })] }),
        JwtModule.register({}),
      ],
      controllers: [StorageUsageController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: WORKSITE_LOCATOR, useValue: new PrismaWorksiteLocator(h.prisma) },
        { provide: FILE_REPOSITORY, useValue: new FileRepository(h.prisma) },
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(new IdentityPrismaService(h.prisma, h.tenant)) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        GetStorageUsageHandler,
      ],
    })
    class HttpModule implements NestModule {
      configure(consumer: MiddlewareConsumer): void {
        consumer.apply(TenantContextMiddleware).forRoutes('*');
      }
    }
    const moduleRef = await Test.createTestingModule({ imports: [HttpModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }]);
    const holding = async (index: number, permissions: Permission[]) => {
      const { id } = accounts[index]!;
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: id } });
      await h.base.userAccess.create({ data: { organizationId, userId: id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return { id, token: await jwt.signAsync({ sub: id, org: organizationId, role: UserRole.WORKER, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 }) };
    };
    const manager = await holding(0, [Permission.ORGANIZATION_MANAGE]);
    const reader = await holding(1, [Permission.ORGANIZATION_READ]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const file = (size: number) =>
      h.base.storedFile.create({ data: { organizationId, worksiteId: worksite.id, kind: 'site_photo', storageKey: `k/${randomUUID()}`, contentType: 'image/jpeg', size, originalName: 'f.jpg', uploadedById: manager.id } });
    return { manager, reader, file };
  }
  const read = (token: string) => app.inject({ method: 'GET', url: '/organization/storage', headers: { authorization: `Bearer ${token}` } });

  it('counts the company’s own files only, from none to full', async () => {
    const c = await aCompany();
    await (await aCompany()).file(LIMIT);
    const empty = await read(c.manager.token);
    expect([empty.statusCode, empty.headers['cache-control'], empty.json()]).toEqual([200, 'no-store', { usedBytes: 0, limitBytes: LIMIT, level: 'ok' }]);
    await c.file(LIMIT * 0.5);
    await c.file(LIMIT * 0.3);
    expect((await read(c.manager.token)).json()).toEqual({ usedBytes: LIMIT * 0.8, limitBytes: LIMIT, level: 'low' });
    await c.file(MAX_FILE_BYTES + 1);
    expect((await read(c.manager.token)).json()).toEqual({ usedBytes: LIMIT * 0.9 + 1, limitBytes: LIMIT, level: 'full' });
  });

  it('is for who manages the company', async () => {
    const c = await aCompany();
    expect((await read(c.reader.token)).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/organization/storage' })).statusCode).toBe(401);
  });
});
