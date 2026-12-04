import { Injectable } from '@nestjs/common';
import { IAssistantConsent } from '@chantia/shared';
import { OrganizationSettings } from '@shared/organization/organization-settings.port';
import { AssistantConsentRepositoryPort } from '../../domain/ports/assistant-consent-repository.port';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';

const toConsent = (row: { id: string; enabled: boolean; createdAt: Date; byName: string }): IAssistantConsent => ({
  id: row.id,
  enabled: row.enabled,
  at: row.createdAt.toISOString(),
  by: row.byName,
});

/** Newest first; two rows of the same millisecond still in a fixed order. */
const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/**
 * Also the answer to « is the assistant on? » for the rest of the API. The
 * company is always in the `where`, besides the tenant layer.
 */
@Injectable()
export class AssistantConsentRepository implements AssistantConsentRepositoryPort, OrganizationSettings {
  constructor(private readonly prisma: IdentityPrismaService) {}

  async latest(organizationId: string): Promise<IAssistantConsent | null> {
    const row = await this.prisma.assistantConsent.findFirst({
      where: { organizationId },
      orderBy: NEWEST_FIRST,
    });
    return row ? toConsent(row) : null;
  }

  async history(organizationId: string): Promise<IAssistantConsent[]> {
    const rows = await this.prisma.assistantConsent.findMany({
      where: { organizationId },
      orderBy: NEWEST_FIRST,
      take: 100,
    });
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

  /** Fails closed: no company named, no consent. */
  async assistantEnabled(organizationId: string): Promise<boolean> {
    if (!organizationId) {
      return false;
    }
    return (await this.latest(organizationId))?.enabled ?? false;
  }
}
