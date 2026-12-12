import { randomUUID } from 'node:crypto';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseGrant, ExternalRole, MAX_FILE_BYTES, Permission, UserRole } from '@chantia/shared';
import { PrismaWorksiteLocator } from '../../src/app/access/infrastructure/worksite-locator';
import { UploadDaoImportCommand, UploadDaoImportHandler } from '../../src/app/dao/application/dao-import.handlers';
import { DaoUploadGate } from '../../src/app/dao/application/dao-upload.gate';
import { DaoImportRepository } from '../../src/app/dao/infrastructure/dao-import.repository';
import { FileStoreService } from '../../src/app/files/application/file-store.service';
import { UploadFileCommand, UploadFileHandler } from '../../src/app/files/application/file.handlers';
import { GetStorageUsageHandler } from '../../src/app/files/application/storage-usage.handler';
import { StorageQuotaExceededException } from '../../src/app/files/domain/file.exceptions';
import { type BlobStore, FILE_REPOSITORY } from '../../src/app/files/domain/file.ports';
import { FileRepository } from '../../src/app/files/infrastructure/file.repository';
import { StorageUsageController } from '../../src/app/files/presentation/storage-usage.controller';
import { ACCESS_GRANTS, JwtAuthGuard, PermissionsGuard, SESSION_LIVENESS, WORKSITE_LOCATOR } from '../../src/app/shared/auth';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { TenantContextMiddleware } from '../../src/app/shared/tenant/tenant-context.middleware';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-storage-usage-spec-90b2';
const ISSUER = 'chantia-identity';
/** The smallest JPEG whose structure holds. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]);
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
    const giving = async (id: string, permissions: Permission[]) => {
      const profile = await h.base.accessProfile.create({ data: { organizationId, name: `p-${randomUUID().slice(0, 8)}`, permissions } });
      await h.base.userAccess.deleteMany({ where: { userId: id } });
      await h.base.userAccess.create({ data: { organizationId, userId: id, profileId: profile.id, allWorksites: true } });
      h.access.changed();
      return { id, token: await jwt.signAsync({ sub: id, org: organizationId, role: UserRole.WORKER, email: `${id}@int.test` }, { secret: SECRET, issuer: ISSUER, expiresIn: 300 }) };
    };
    const manager = await giving(accounts[0]!.id, [Permission.ORGANIZATION_MANAGE]);
    const reader = await giving(accounts[1]!.id, [Permission.ORGANIZATION_READ]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
    const file = (size: number) =>
      h.base.storedFile.create({ data: { organizationId, worksiteId: worksite.id, kind: 'site_photo', storageKey: `k/${randomUUID()}`, contentType: 'image/jpeg', size, originalName: 'f.jpg', uploadedById: manager.id } });
    /** A tender's draft, its three files of this size in all. */
    const draft = (size: number) => {
      const id = randomUUID();
      const one = (fileId = randomUUID()) => ({ id: fileId, storageKey: `org/${organizationId}/dao/${id}/${fileId}.pdf`, kind: 'pdf', contentType: 'application/pdf', size: size / 3, originalName: 'a.pdf' });
      return h.base.daoImport.create({ data: { id, organizationId, createdById: manager.id, createdByName: 'Int', status: 'uploading', files: { create: [one(), one(), one()] } } });
    };
    /** The client's engineer, holding the right by a profile made by hand. */
    const outside = async () => {
      const { id } = await h.as(organizationId, () =>
        h.users.save(User.create({ id: randomUUID(), organizationId, email: `${randomUUID().slice(0, 8)}@moe.int.test`, passwordHash: 'scrypt$test', firstName: 'Nadia', lastName: 'Gharbi', role: UserRole.WORKER, active: true, joinedAt: new Date(), externalRole: ExternalRole.ENGINEER })),
      );
      return giving(id, [Permission.ORGANIZATION_MANAGE]);
    };
    return { organizationId, worksite, manager, reader, file, draft, outside };
  }
  const read = (token: string) => app.inject({ method: 'GET', url: '/organization/storage', headers: { authorization: `Bearer ${token}` } });

  it('counts the company’s own files only, from none to full', async () => {
    const c = await aCompany();
    await (await aCompany()).file(LIMIT);
    const empty = await read(c.manager.token);
    expect([empty.statusCode, empty.headers['cache-control'], empty.json()]).toEqual([200, 'no-store', { usedBytes: 0, limitBytes: LIMIT, level: 'ok' }]);
    await c.file(LIMIT * 0.5);
    // A tender not validated yet takes its place too.
    await c.draft(LIMIT * 0.3);
    expect((await read(c.manager.token)).json()).toEqual({ usedBytes: LIMIT * 0.8, limitBytes: LIMIT, level: 'low' });
    await c.file(MAX_FILE_BYTES + 1);
    expect((await read(c.manager.token)).json()).toEqual({ usedBytes: LIMIT * 0.9 + 1, limitBytes: LIMIT, level: 'full' });
  });

  it('refuses a tender its drafts leave no room for, and still takes a photo from the site', async () => {
    const c = await aCompany();
    await c.draft(LIMIT * 0.6);
    await c.draft(LIMIT * 0.6);
    expect((await read(c.manager.token)).json()).toEqual({ usedBytes: LIMIT * 1.2, limitBytes: LIMIT, level: 'full' });

    const kept: string[] = [];
    const blobs: BlobStore = { available: true, put: async (key) => void kept.push(key), delete: async () => undefined, signedUrl: async () => '', get: async () => null };
    const config = { getOrThrow: () => ({ quotaBytes: LIMIT }) } as unknown as ConfigService;
    const files = new FileRepository(h.prisma);
    const { organizationId, manager, worksite } = c;
    const caller = { id: manager.id, organizationId, grant: baseGrant(UserRole.ADMIN, 'all') };
    const photo = await h.as(organizationId, () => new UploadFileHandler(blobs, files, config).execute(new UploadFileCommand(caller, worksite.id, { bytes: JPEG, name: 'a.jpg', kind: 'site_photo' })));
    expect(kept).toHaveLength(1);
    expect(await h.base.storedFile.count({ where: { id: photo.id, organizationId } })).toBe(1);

    const tender = new UploadDaoImportHandler(new DaoImportRepository(h.prisma), blobs, new FileStoreService(blobs, files, config), config, new DaoUploadGate());
    async function* arriving() {
      yield { name: 'a.pdf', bytes: Buffer.from('%PDF-1.7 int') };
    }
    await expect(h.as(organizationId, () => tender.execute(new UploadDaoImportCommand(caller, arriving())))).rejects.toBeInstanceOf(StorageQuotaExceededException);
    expect(kept).toHaveLength(1);
  });

  it('is for who manages the company, never an outside party', async () => {
    const c = await aCompany();
    expect((await read((await c.outside()).token)).statusCode).toBe(403);
    expect((await read(c.reader.token)).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/organization/storage' })).statusCode).toBe(401);
  });
});
