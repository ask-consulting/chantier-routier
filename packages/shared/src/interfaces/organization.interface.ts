/** Who turned the AI assistant on or off, and when. */
export interface IAssistantConsent {
  id: string;
  enabled: boolean;
  at: string;
  /** The name as it was then: the account may be gone. */
  by: string;
}

/** Tenant — every business row is isolated by `organizationId` — as Paramètres › Entreprise shows it. */
export interface IOrganization {
  id: string;
  name: string;
  /** Fixed once there is data: every amount means something in it. */
  currency: string;
  legalName: string | null;
  taxId: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  /** The latest consent; `enabled: false` and no date when it was never turned on. */
  assistant: { enabled: boolean; since: string | null; by: string | null };
}

export interface IUpdateOrganization {
  name?: string;
  legalName?: string | null;
  taxId?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface ISetAssistant {
  enabled: boolean;
}
