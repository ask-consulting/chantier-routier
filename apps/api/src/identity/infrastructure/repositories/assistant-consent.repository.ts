import { Injectable } from '@nestjs/common';
import { IAssistantConsent } from '@chantia/shared';
import { OrganizationSettings } from '@shared/organization/organization-settings.port';
import { AssistantConsentRepositoryPort } from '../../domain/ports/assistant-consent-repository.port';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';

const toConsent = (row: { enabled: boolean; at: Date; byName: string }): IAssistantConsent => ({
  enabled: row.enabled,
  at: row.at.toISOString(),
  by: row.byName,
});

/** Also the answer to « is the assistant on? » for the rest of the API. */
@Injectable()
export class AssistantConsentRepository implements AssistantConsentRepositoryPort, OrganizationSettings {
  constructor(private readonly prisma: IdentityPrismaService) {}

  async latest(): Promise<IAssistantConsent | null> {
    const row = await this.prisma.assistantConsent.findFirst({ orderBy: { at: 'desc' } });
    return row ? toConsent(row) : null;
  }

  async history(): Promise<IAssistantConsent[]> {
    const rows = await this.prisma.assistantConsent.findMany({ orderBy: { at: 'desc' }, take: 100 });
    return rows.map(toConsent);
  }

  async add(consent: {
    organizationId: string;
    enabled: boolean;
    byId: string;
    byName: string;
  }): Promise<IAssistantConsent> {
    return toConsent(await this.prisma.assistantConsent.create({ data: consent }));
  }

  async assistantEnabled(): Promise<boolean> {
    return (await this.latest())?.enabled ?? false;
  }
}
