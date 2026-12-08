import { DEFAULT_LOCALE, ExternalRole, isUsableAccount, Locale, UserKind, UserRole } from '@chantia/shared';

/**
 * Account aggregate root.
 *
 * Immutable: every mutation returns a new instance, so a handler cannot leave a
 * half-updated entity behind when a later step throws.
 */
export class User {
  constructor(
    public readonly id: string,
    public readonly organizationId: string,
    public readonly email: string,
    /**
     * Null between the invitation and its acceptance: the account exists and
     * carries a role, but cannot yet authenticate.
     */
    public readonly passwordHash: string | null,
    public readonly firstName: string,
    public readonly lastName: string,
    /**
     * The staff role. An outside party's is stored as `worker` and grants
     * nothing — so a rule about roles asks `kind` first: « role is worker »
     * alone does not mean « a worker ».
     */
    public readonly role: UserRole,
    public readonly active: boolean,
    /** Soft reference to a `Worker` in the business context; no foreign key. */
    public readonly workerId: string | null,
    public readonly locale: Locale,
    public readonly lastLoginAt: Date | null,
    public readonly createdAt?: Date,
    public readonly updatedAt?: Date,
    /**
     * Set for an outside party (docs/02 §3.17), null for staff: the one field
     * that says which. Every wither below carries it over.
     */
    public readonly externalRole: ExternalRole | null = null,
    /**
     * The person this account belongs to — who signs in, with what name and
     * language. One person may have accounts in several companies.
     */
    public readonly personId: string = id,
    /**
     * When the person accepted this account — null while it is only an
     * invitation. A person who already signs in elsewhere has a password before
     * they join: the password alone does not open an account (see `canAuthenticate`).
     */
    public readonly joinedAt: Date | null = null,
  ) {}

  static create(props: {
    id: string;
    organizationId: string;
    email: string;
    passwordHash?: string | null;
    firstName: string;
    lastName: string;
    role?: UserRole;
    active?: boolean;
    workerId?: string | null;
    locale?: Locale;
    lastLoginAt?: Date | null;
    createdAt?: Date;
    updatedAt?: Date;
    externalRole?: ExternalRole | null;
    /** Defaults to the account's id: a person created with their first account takes it. */
    personId?: string;
    /** Null — an invitation — unless the account is created already accepted (sign-up, seeding). */
    joinedAt?: Date | null;
  }): User {
    return new User(
      props.id,
      props.organizationId,
      User.normalizeEmail(props.email),
      props.passwordHash ?? null,
      props.firstName.trim(),
      props.lastName.trim(),
      props.role ?? UserRole.WORKER,
      props.active ?? true,
      props.workerId ?? null,
      props.locale ?? DEFAULT_LOCALE,
      props.lastLoginAt ?? null,
      props.createdAt,
      props.updatedAt,
      props.externalRole ?? null,
      props.personId ?? props.id,
      props.joinedAt ?? null,
    );
  }

  /**
   * Emails are the login identifier, so they are compared case-insensitively.
   * Normalising on the way in keeps lookups a plain indexed equality match.
   */
  static normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  get kind(): UserKind {
    return this.externalRole ? UserKind.EXTERNAL : UserKind.STAFF;
  }

  get fullName(): string {
    return `${this.firstName} ${this.lastName}`.trim();
  }

  /**
   * True when this account may obtain a session.
   *
   * The one definition, shared with the database's (`USABLE_ACCOUNT`): active,
   * joined, and a person with a password. An invitation not yet accepted is a
   * « no » even when the person signs in elsewhere.
   */
  canAuthenticate(): boolean {
    return isUsableAccount(this);
  }

  /** False while the invitation is still outstanding — whatever the person has elsewhere. */
  hasPassword(): boolean {
    // Joined, too: a person invited by a second company has a password from
    // the first — this company must not see it, nor that they exist elsewhere.
    return this.joinedAt !== null && this.passwordHash !== null;
  }

  withPasswordHash(passwordHash: string): User {
    return new User(
      this.id,
      this.organizationId,
      this.email,
      passwordHash,
      this.firstName,
      this.lastName,
      this.role,
      this.active,
      this.workerId,
      this.locale,
      this.lastLoginAt,
      this.createdAt,
      this.updatedAt,
      this.externalRole,
      this.personId,
      this.joinedAt,
    );
  }

  withProfile(changes: {
    firstName?: string;
    lastName?: string;
    role?: UserRole;
    active?: boolean;
    workerId?: string | null;
  }): User {
    return new User(
      this.id,
      this.organizationId,
      this.email,
      this.passwordHash,
      changes.firstName?.trim() ?? this.firstName,
      changes.lastName?.trim() ?? this.lastName,
      changes.role ?? this.role,
      changes.active ?? this.active,
      changes.workerId !== undefined ? changes.workerId : this.workerId,
      this.locale,
      this.lastLoginAt,
      this.createdAt,
      this.updatedAt,
      this.externalRole,
      this.personId,
      this.joinedAt,
    );
  }

  /** Changing the interface language — a preference, not a profile edit. */
  withLocale(locale: Locale): User {
    return new User(
      this.id,
      this.organizationId,
      this.email,
      this.passwordHash,
      this.firstName,
      this.lastName,
      this.role,
      this.active,
      this.workerId,
      locale,
      this.lastLoginAt,
      this.createdAt,
      this.updatedAt,
      this.externalRole,
      this.personId,
      this.joinedAt,
    );
  }

  withLastLoginAt(lastLoginAt: Date): User {
    return new User(
      this.id,
      this.organizationId,
      this.email,
      this.passwordHash,
      this.firstName,
      this.lastName,
      this.role,
      this.active,
      this.workerId,
      this.locale,
      lastLoginAt,
      this.createdAt,
      this.updatedAt,
      this.externalRole,
      this.personId,
      this.joinedAt,
    );
  }
}
