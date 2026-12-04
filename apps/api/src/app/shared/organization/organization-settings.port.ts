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
   * Whether that company has the assistant on. Every AI function asks before
   * sending anything to the provider — named explicitly, not taken from the
   * request: a job in the background has no request, and knows its company.
   * No company, no consent: the answer is then `false`.
   */
  assistantEnabled(organizationId: string): Promise<boolean>;
}
