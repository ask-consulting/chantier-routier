import { Global, Module } from '@nestjs/common';
import { ORGANIZATION_SETTINGS } from '@shared/organization/organization-settings.port';
import { IdentityPrismaService } from './infrastructure/persistence/identity-prisma.service';
import { AssistantConsentRepository } from './infrastructure/repositories/assistant-consent.repository';
import { PrismaAccountDirectory } from './infrastructure/repositories/account-directory';
import { ACCOUNT_DIRECTORY } from '@shared/accounts/account-directory.port';
import { ACCOUNT_WORKERS } from '@shared/accounts/account-workers.port';
import { ACCOUNT_NAMES } from '@shared/accounts/account-names.port';
import { SESSION_LIVENESS } from '@shared/auth/session-liveness.port';
import { PrismaSessionLiveness } from './infrastructure/sessions/session-liveness';

/**
 * What identity tells the rest of the API — about the company, and the names
 * of its accounts, whether a session stands. Global, so a module asks through `ORGANIZATION_SETTINGS` or
 * `ACCOUNT_DIRECTORY` without importing identity.
 */
@Global()
@Module({
  // Only the question is exported: writing a consent stays identity's own
  // (its module wires the same repository under its port).
  providers: [
    IdentityPrismaService,
    AssistantConsentRepository,
    { provide: ORGANIZATION_SETTINGS, useExisting: AssistantConsentRepository },
    { provide: ACCOUNT_DIRECTORY, useClass: PrismaAccountDirectory },
    { provide: ACCOUNT_WORKERS, useClass: PrismaAccountDirectory },
    { provide: ACCOUNT_NAMES, useClass: PrismaAccountDirectory },
    // Asked by the guard on every request with a session: does it still stand.
    { provide: SESSION_LIVENESS, useClass: PrismaSessionLiveness },
  ],
  exports: [ORGANIZATION_SETTINGS, ACCOUNT_DIRECTORY, ACCOUNT_WORKERS, ACCOUNT_NAMES, SESSION_LIVENESS],
})
export class OrganizationSettingsModule {}
