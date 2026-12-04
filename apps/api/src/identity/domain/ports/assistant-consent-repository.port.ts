import type { IAssistantConsent } from '@chantia/shared';

export const ASSISTANT_CONSENT_REPOSITORY_PORT = Symbol('AssistantConsentRepository');

/**
 * The company is named in every read, on purpose — unlike the rest of the API.
 * A consent decides what leaves for an AI provider: it must fail closed, and
 * not rest on a tenant context that a background job does not have.
 */
export interface AssistantConsentRepositoryPort {
  latest(organizationId: string): Promise<IAssistantConsent | null>;
  /** Newest first. */
  history(organizationId: string): Promise<IAssistantConsent[]>;
  add(consent: { organizationId: string; enabled: boolean; byId: string; byName: string }): Promise<IAssistantConsent>;
}
