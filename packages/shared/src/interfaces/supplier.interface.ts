/**
 * Who a company buys its materials from — a quarry, a cement dealer, a
 * hardware store. Known to the whole company, like its clients: a supplier is
 * not tied to one worksite.
 */
export interface ISupplier {
  id: string;
  organizationId: string;
  name: string;
  /**
   * The matricule fiscal, normalized — see `normalizeTaxId`. Unique among the
   * company's current suppliers; `null` when not known yet.
   */
  taxId: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/** A supplier as a caller sends it to create one. */
export interface ICreateSupplier {
  name: string;
  taxId?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
}

/** Partial: `undefined` leaves a field, `null` clears it. */
export type IUpdateSupplier = Partial<ICreateSupplier>;
