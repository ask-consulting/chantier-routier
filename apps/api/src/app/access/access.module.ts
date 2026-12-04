import { Global, Module } from '@nestjs/common';
import { ACCESS_GRANTS, ACCESS_SYNC } from '@shared/auth';
import { AccessService } from './application/access.service';
import { ACCESS_REPOSITORY } from './domain/access-repository.port';
import { AccessRepository } from './infrastructure/access.repository';
import { AccessController } from './presentation/access.controller';

/**
 * Profiles and accesses: who may do what, on which worksites.
 *
 * Global, because two places outside it need it without importing it: the
 * permissions guard, which every route goes through, and identity, which keeps
 * an account's access in step with its role. Each reaches it through a token
 * it declares itself (`@shared/auth`), not through this module.
 */
@Global()
@Module({
  controllers: [AccessController],
  providers: [
    { provide: ACCESS_REPOSITORY, useClass: AccessRepository },
    AccessService,
    { provide: ACCESS_GRANTS, useExisting: AccessService },
    { provide: ACCESS_SYNC, useExisting: AccessService },
  ],
  exports: [AccessService, ACCESS_GRANTS, ACCESS_SYNC],
})
export class AccessModule {}
