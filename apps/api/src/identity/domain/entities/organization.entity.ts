import { normalizeTaxId } from '@chantia/shared';
/** Tenant aggregate root. Owned by the identity context. */
export class Organization {
  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly currency: string,
    public readonly createdAt?: Date,
    public readonly updatedAt?: Date,
    public readonly legalName: string | null = null,
    public readonly taxId: string | null = null,
    public readonly address: string | null = null,
    public readonly phone: string | null = null,
    public readonly email: string | null = null,
  ) {}

  static create(props: {
    id: string;
    name: string;
    currency?: string;
    createdAt?: Date;
    updatedAt?: Date;
    legalName?: string | null;
    taxId?: string | null;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
  }): Organization {
    return new Organization(
      props.id,
      props.name.trim(),
      props.currency ?? 'TND',
      props.createdAt,
      props.updatedAt,
      blankToNull(props.legalName),
      normalizeTaxId(props.taxId),
      blankToNull(props.address),
      blankToNull(props.phone),
      blankToNull(props.email),
    );
  }

  /** The same company, with its facts changed — but never its currency. */
  withDetails(changes: {
    name?: string;
    legalName?: string | null;
    taxId?: string | null;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
  }): Organization {
    const pick = <K extends keyof typeof changes>(key: K, current: string | null) =>
      changes[key] === undefined ? current : (changes[key] as string | null);
    return Organization.create({
      id: this.id,
      name: changes.name ?? this.name,
      currency: this.currency,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      legalName: pick('legalName', this.legalName),
      taxId: pick('taxId', this.taxId),
      address: pick('address', this.address),
      phone: pick('phone', this.phone),
      email: pick('email', this.email),
    });
  }
}

/** An emptied field is no value, not an empty one. */
function blankToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
