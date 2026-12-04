/**
 * What the company decided about itself that other modules must respect —
 * today, whether its data may go to the AI assistant's provider.
 *
 * Declared here, by its consumers; identity, which owns the organization,
 * provides it. A module of `app/` never imports identity (docs/06, rule 3).
 */
export const ORGANIZATION_SETTINGS = Symbol('OrganizationSettings');

export interface OrganizationSettings {
  /**
   * Whether the caller's company has the assistant on. Every AI function asks
   * before sending anything to the provider.
   */
  assistantEnabled(): Promise<boolean>;
}
