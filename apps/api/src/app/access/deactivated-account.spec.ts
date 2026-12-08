import { Controller, Get, Param } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Permission, ROLE_PERMISSIONS, UserRole } from '@chantia/shared';
import {
  ACCESS_GRANTS,
  JwtAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  Roles,
  RolesGuard,
  SESSION_LIVENESS,
  WORKSITE_LOCATOR,
} from '@shared/auth';
import { TenantContext } from '@shared/tenant/tenant-context';
import { AccessService } from './application/access.service';
import { AccessRepositoryPort } from './domain/access-repository.port';

/**
 * A deactivated account is out at its very next request — on every kind of
 * route, not only those asking for a permission — and a reactivated one is
 * back in as fast. End to end through the real guards, in their real order,
 * and the real `AccessService` cache; only the database is a map.
 *
 * `changed()` is what `UpdateUserHandler` calls on (de)activation
 * (`update-user.handler.spec.ts`): here it stands for that call.
 */

const SECRET = 'test-only-secret-for-the-deactivation-spec-41f9';
const ISSUER = 'chantia-identity';
const WORKSITE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

@Controller()
class ProbeController {
  /** A business route: a permission, on a worksite. */
  @Get('worksites/:worksiteId')
  @RequirePermissions(Permission.WORKSITE_READ)
  worksite(@Param('worksiteId') worksiteId: string): { id: string } {
    return { id: worksiteId };
  }

  /** Like `/auth/me` or the preferences: authentication alone. */
  @Get('auth/me')
  me(): { ok: true } {
    return { ok: true };
  }

  /** Guarded by a role, with no permission named. */
  @Get('by-role')
  @Roles(UserRole.SITE_MANAGER)
  byRole(): { ok: true } {
    return { ok: true };
  }
}

const accounts = new Map<string, boolean>();
const store = {
  loadStanding: async (userId: string) =>
    accounts.get(userId)
      ? {
          active: true,
          grant: {
            accesses: [{ permissions: [...ROLE_PERMISSIONS[UserRole.SITE_MANAGER]], allWorksites: true, worksiteIds: [] }],
          },
        }
      : { active: false, grant: { accesses: [] } },
} as unknown as AccessRepositoryPort;

describe('a deactivated account, through the guards', () => {
  let app: NestFastifyApplication;
  let access: AccessService;
  let token: string;

  beforeAll(async () => {
    access = new AccessService(store);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })],
        }),
        JwtModule.register({}),
      ],
      controllers: [ProbeController],
      providers: [
        TenantContext,
        { provide: ACCESS_GRANTS, useValue: access },
        { provide: SESSION_LIVENESS, useValue: { isLive: async () => true } },
        { provide: WORKSITE_LOCATOR, useValue: { worksiteOf: async (_kind: string, id: string) => id } },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    token = await new JwtService().signAsync(
      { sub: 'u-1', org: 'org-1', role: UserRole.SITE_MANAGER, email: 'chef@chantia.tn' },
      { secret: SECRET, issuer: ISSUER, expiresIn: 300 },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    accounts.set('u-1', true);
    access.changed();
  });

  const statuses = async () =>
    Promise.all(
      [`/worksites/${WORKSITE}`, '/auth/me', '/by-role'].map(async (url) => {
        const response = await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
        return response.statusCode;
      }),
    );

  it('lets an active account in everywhere', async () => {
    expect(await statuses()).toEqual([200, 200, 200]);
  });

  it('answers 401 on every route at the next request once it is deactivated — its token still valid', async () => {
    expect(await statuses()).toEqual([200, 200, 200]);

    accounts.set('u-1', false);
    access.changed();

    expect(await statuses()).toEqual([401, 401, 401]);
  });

  it('lets a reactivated account back in at once, without waiting for the cache', async () => {
    accounts.set('u-1', false);
    access.changed();
    expect(await statuses()).toEqual([401, 401, 401]);

    accounts.set('u-1', true);
    access.changed();

    expect(await statuses()).toEqual([200, 200, 200]);
  });
});
