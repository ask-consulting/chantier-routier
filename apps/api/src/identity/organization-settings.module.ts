import { Global, Module } from '@nestjs/common';
import { ORGANIZATION_SETTINGS } from '@shared/organization/organization-settings.port';
import { ASSISTANT_CONSENT_REPOSITORY_PORT } from './domain/ports/assistant-consent-repository.port';
import { IdentityPrismaService } from './infrastructure/persistence/identity-prisma.service';
import { AssistantConsentRepository } from './infrastructure/repositories/assistant-consent.repository';

/**
 * What identity tells the rest of the API about the company. Global, so a
 * module asks through `ORGANIZATION_SETTINGS` without importing identity.
 */
@Global()
@Module({
  providers: [
    IdentityPrismaService,
    AssistantConsentRepository,
    { provide: ASSISTANT_CONSENT_REPOSITORY_PORT, useExisting: AssistantConsentRepository },
    { provide: ORGANIZATION_SETTINGS, useExisting: AssistantConsentRepository },
  ],
  exports: [ASSISTANT_CONSENT_REPOSITORY_PORT, ORGANIZATION_SETTINGS],
})
export class OrganizationSettingsModule {}
