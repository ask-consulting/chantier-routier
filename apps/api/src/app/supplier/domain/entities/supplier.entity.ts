import { normalizeTaxId } from '@chantia/shared';
import { InvalidSupplierNameException } from '../exceptions/supplier.exceptions';

export interface SupplierFields {
  name: string;
  taxId: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
}

/**
 * Supplier aggregate root — who the company buys its materials from.
 *
 * Its invariants live here, so no write path skips them: a name that is not
 * blank, and a matricule fiscal kept in one spelling (`normalizeTaxId`), so the
 * database can tell two suppliers apart with a plain unique index.
 */
export class Supplier {
  private constructor(
    public readonly id: string,
    public readonly organizationId: string,
    public readonly fields: SupplierFields,
    /** When this supplier was removed, or `null` while current. Orders will point here. */
    public readonly deletedAt: Date | null,
    public readonly createdAt?: Date,
    public readonly updatedAt?: Date,
  ) {}

  /** @throws InvalidSupplierNameException when the name is blank. */
  static create(props: {
    id: string;
    organizationId: string;
    name: string;
    taxId?: string | null;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    notes?: string | null;
    deletedAt?: Date | null;
    createdAt?: Date;
    updatedAt?: Date;
  }): Supplier {
    const name = clean(props.name);
    if (!name) {
      throw new InvalidSupplierNameException();
    }
    return new Supplier(
      props.id,
      props.organizationId,
      {
        name,
        taxId: normalizeTaxId(props.taxId),
        phone: clean(props.phone),
        email: clean(props.email)?.toLowerCase() ?? null,
        address: clean(props.address),
        notes: clean(props.notes),
      },
      props.deletedAt ?? null,
      props.createdAt,
      props.updatedAt,
    );
  }

  get name(): string {
    return this.fields.name;
  }

  get taxId(): string | null {
    return this.fields.taxId;
  }

  isDeleted(): boolean {
    return this.deletedAt !== null;
  }

  /** A changed copy, re-validated. `undefined` leaves a field; `null` clears it. */
  with(changes: Partial<SupplierFields>): Supplier {
    const pick = <K extends keyof SupplierFields>(key: K): SupplierFields[K] =>
      changes[key] === undefined ? this.fields[key] : (changes[key] as SupplierFields[K]);
    return Supplier.create({
      id: this.id,
      organizationId: this.organizationId,
      name: pick('name'),
      taxId: pick('taxId'),
      phone: pick('phone'),
      email: pick('email'),
      address: pick('address'),
      notes: pick('notes'),
      deletedAt: this.deletedAt,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    });
  }

  /** Marks this supplier removed, without discarding it. */
  deleted(at: Date = new Date()): Supplier {
    return new Supplier(this.id, this.organizationId, this.fields, at, this.createdAt, this.updatedAt);
  }
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
