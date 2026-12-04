import { Global, Module } from '@nestjs/common';
import { ORGANIZATION_SETTINGS } from '@shared/organization/organization-settings.port';
import { IdentityPrismaService } from './infrastructure/persistence/identity-prisma.service';
import { AssistantConsentRepository } from './infrastructure/repositories/assistant-consent.repository';

/**
 * What identity tells the rest of the API about the company. Global, so a
 * module asks through `ORGANIZATION_SETTINGS` without importing identity.
 */
@Global()
@Module({
  // Only the question is exported: writing a consent stays identity's own
  // (its module wires the same repository under its port).
  providers: [
    IdentityPrismaService,
    AssistantConsentRepository,
    { provide: ORGANIZATION_SETTINGS, useExisting: AssistantConsentRepository },
  ],
  exports: [ORGANIZATION_SETTINGS],
})
export class OrganizationSettingsModule {}
