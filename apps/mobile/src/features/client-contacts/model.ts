import type { IClient, IClientContact } from '@chantia/shared';

/**
 * Someone to call at the worksite's client, as the phone shows and keeps it —
 * taken field by field (a list of what is kept, never of what is dropped):
 * the billing address, the organization and whatever the API adds one day
 * never reach the phone's storage.
 */
export interface Contact {
  id: string;
  name: string;
  position: string | null;
  mobilePhone: string | null;
  landlinePhone: string | null;
  email: string | null;
  isPrimary: boolean;
}

export interface ClientContacts {
  /** `null`: the worksite has no client. */
  clientName: string | null;
  contacts: Contact[];
}

const contactOf = (contact: IClientContact): Contact => ({
  id: contact.id,
  name: [contact.firstName, contact.lastName].filter((part) => part !== null && part.trim() !== '').join(' '),
  position: contact.position,
  mobilePhone: contact.mobilePhone,
  landlinePhone: contact.landlinePhone,
  email: contact.email,
  isPrimary: contact.isPrimary,
});

/** The primary one first, then by name. */
export const clientContacts = (client: IClient | null): ClientContacts => ({
  clientName: client?.displayName ?? null,
  contacts: (client?.contacts ?? []).map(contactOf).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name)),
});

/**
 * The `tel:` link, built from the number's « + » and digits only, once spaces,
 * dashes, dots and brackets are taken out — anything else in it, and there is no link.
 */
export function telLink(phone: string): string | null {
  const digits = phone.replace(/[\s.()-]/g, '');
  return /^\+?[0-9]{4,20}$/.test(digits) ? `tel:${digits}` : null;
}

/** The `mailto:` link: an address of a valid shape only, its local part encoded, the « @ » as it is — never a header, never a second recipient. */
export function mailLink(email: string): string | null {
  const address = /^([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})$/.exec(email.trim());
  return address ? `mailto:${encodeURIComponent(address[1]!)}@${address[2]!}` : null;
}

const FIELDS = ['id', 'name', 'position', 'mobilePhone', 'landlinePhone', 'email', 'isPrimary'];
const textOrNull = (value: unknown) => value === null || typeof value === 'string';

function isContact(value: unknown): value is Contact {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const contact = value as Record<string, unknown>;
  return (
    // No field it never writes; each of its own checked below.
    Object.keys(contact).every((key) => FIELDS.includes(key)) &&
    typeof contact.id === 'string' &&
    typeof contact.name === 'string' &&
    textOrNull(contact.position) &&
    textOrNull(contact.mobilePhone) &&
    textOrNull(contact.landlinePhone) &&
    textOrNull(contact.email) &&
    typeof contact.isPrimary === 'boolean'
  );
}

/** Read back from the phone: exactly as this app writes it, or it is not shown. */
export function isClientContacts(value: unknown): value is ClientContacts {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const kept = value as Record<string, unknown>;
  return (
    Object.keys(kept).every((key) => key === 'clientName' || key === 'contacts') &&
    textOrNull(kept.clientName) &&
    Array.isArray(kept.contacts) &&
    kept.contacts.every(isContact)
  );
}
