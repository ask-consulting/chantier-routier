import { Global, Module } from '@nestjs/common';
import { ORGANIZATION_SETTINGS } from '@shared/organization/organization-settings.port';
import { IdentityPrismaService } from './infrastructure/persistence/identity-prisma.service';
import { AssistantConsentRepository } from './infrastructure/repositories/assistant-consent.repository';
import { PrismaAccountDirectory } from './infrastructure/repositories/account-directory';
import { ACCOUNT_DIRECTORY } from '@shared/accounts/account-directory.port';

/**
 * What identity tells the rest of the API — about the company, and the names
 * of its accounts. Global, so a module asks through `ORGANIZATION_SETTINGS` or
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
  ],
  exports: [ORGANIZATION_SETTINGS, ACCOUNT_DIRECTORY],
})
export class OrganizationSettingsModule {}
