import type { IAssistantConsent } from '@chantia/shared';

export const ASSISTANT_CONSENT_REPOSITORY_PORT = Symbol('AssistantConsentRepository');

/** No tenant in any signature: the rows carry `organization_id`, the Prisma layer scopes them. */
export interface AssistantConsentRepositoryPort {
  latest(): Promise<IAssistantConsent | null>;
  /** Newest first. */
  history(): Promise<IAssistantConsent[]>;
  add(consent: { organizationId: string; enabled: boolean; byId: string; byName: string }): Promise<IAssistantConsent>;
}
