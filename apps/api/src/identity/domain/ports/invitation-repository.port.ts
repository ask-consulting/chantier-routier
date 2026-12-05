import { InvitationStatus } from '@chantia/shared';
import { SearchResult } from '@shared/domain/search.types';
import { Invitation } from '../entities/invitation.entity';

/** What the invitations screen may narrow its list by. */
export interface InvitationSearchParams {
  /** Always set by the controller from the caller's token, never from the request. */
  organizationId: string;
  page?: number;
  limit?: number;
  /** Free text over first name, last name and email. */
  search?: string;
  status?: InvitationStatus;
}

export interface InvitationRepositoryPort {
  findById(id: string): Promise<Invitation | null>;
  findByTokenHash(tokenHash: string): Promise<Invitation | null>;
  /**
   * The screen's list: invitations of one organization, ordered pending first,
   * each carrying its `invitee` and its `invitedBy` — the list shows people, and
   * a second query per row to name them would be the classic N+1.
   */
  search(params: InvitationSearchParams): Promise<SearchResult<Invitation>>;
  save(invitation: Invitation): Promise<Invitation>;
  /**
   * Closes every outstanding invitation of a user by expiring it. Called before
   * issuing a new one, so re-inviting somebody invalidates the link already
   * sent — otherwise a forwarded old link would stay live alongside the new one.
   *
   * Expired rather than accepted: both make the token unusable, but only one of
   * them is true. Marking a link "accepted" that nobody ever accepted made the
   * invitations screen lie about the one thing it exists to show.
   */
  revokeOutstandingFor(userId: string, at?: Date, except?: string): Promise<number>;
  /**
   * Consumes the link and sets the password, in one transaction, only if the
   * invitation is still pending at that instant — not accepted, not expired,
   * not cancelled. False, and nothing written, otherwise.
   */
  acceptWithPassword(
    invitationId: string,
    tokenHash: string,
    userId: string,
    passwordHash: string,
    at: Date,
    /** The code checked: still the one on the row, still good — spent with the link (#126). */
    codeHash: string,
    /** The name the new person confirmed (#132): each part given replaces the invitation's. */
    chosen?: { firstName?: string; lastName?: string },
  ): Promise<boolean>;
  /**
   * Accepts an invitation for a person who already has a password (PR 2b):
   * the link is spent and the account joined, together, and only if the
   * invitation is still pending and the account active at that instant. The
   * person is not written. False when any of that no longer holds.
   */
  joinWithExistingAccount(invitationId: string, tokenHash: string, userId: string, at: Date, codeHash: string): Promise<boolean>;
  /**
   * A new code on a pending invitation (#126), if its limits allow: at most
   * `perHour` in the last hour and `perInvitation` in all. The previous code
   * is replaced, its tries reset. False when a limit, or the link, says no.
   */
  issueCode(
    invitationId: string,
    tokenHash: string,
    codeHash: string,
    at: Date,
    limits: { perHour: number; perInvitation: number; ttlMs: number },
  ): Promise<boolean>;
  /**
   * Takes one try on the invitation's current code — before it is compared,
   * so that tries made at once cannot exceed the limit — and hands back the
   * code's hash. Null when there is no code, it expired, or its tries are spent.
   */
  spendCodeTry(invitationId: string, at: Date, maxAttempts: number): Promise<string | null>;
  /** The try given back: the code was right (a wrong password after it is not the code's fault). */
  giveBackCodeTry(invitationId: string, codeHash: string): Promise<void>;
  /**
   * One try on the allowance of wrong codes for an address a company invited
   * (#126): at most `max` in `windowMs`, whatever link, invitation or account
   * they came through. Keyed by the company and the address's HMAC — another
   * company's tries never count here. False when spent.
   */
  spendAddressCodeTry(address: InvitedAddress, at: Date, limits: { max: number; windowMs: number }): Promise<boolean>;
  giveBackAddressCodeTry(address: InvitedAddress): Promise<void>;
  /** An administrator's reset of that allowance: at most one per `minIntervalMs`. False if too soon. */
  resetAddressCodeTries(address: InvitedAddress, at: Date, minIntervalMs: number): Promise<boolean>;
  /**
   * A new link on the same row, only if it is still pending at that instant:
   * an invitation accepted a moment ago is never reopened. Any other link of
   * the person closes in the same transaction. False otherwise.
   */
  /**
   * …and at most `perHour` resends in the last hour (#126), counted in the
   * same conditional write: two resends at once cannot both pass the limit.
   */
  reissue(invitationId: string, tokenHash: string, expiresAt: Date, at: Date, perHour: number): Promise<'reissued' | 'not-pending' | 'too-many'>;
  /**
   * Housekeeping: drops rows that can no longer be used, as of now. No date
   * is taken: a caller passing one ahead of time could sweep what still counts.
   */
  deleteExpired(): Promise<number>;
}

/** An invited address as its wrong codes are counted: the inviting company, and the address's HMAC. */
export interface InvitedAddress {
  organizationId: string;
  key: string;
}

export const INVITATION_REPOSITORY_PORT = Symbol('InvitationRepositoryPort');
