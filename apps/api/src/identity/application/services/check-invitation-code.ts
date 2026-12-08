import {
  InvalidInvitationCodeException,
  TooManyInvitationCodeTriesException,
} from '../../domain/exceptions/identity.exceptions';
import { InvitationRepositoryPort } from '../../domain/ports/invitation-repository.port';
import { INVITATION_CODE, InvitationCodes } from './invitation-code.service';

/**
 * The code given with an acceptance (#126), checked:
 *
 *   1. a try on the invitation's live code, taken before any comparison so
 *      that tries made at once cannot exceed its limit. No live code: refused,
 *      and nothing counted against the address — or whoever holds the link
 *      could lock the invited person out without even asking for a code;
 *   2. a try on the allowance of the address this company invited (20 a
 *      day), which no resend, new invitation or deleted account starts over
 *      — and which no other company's tries touch;
 *   3. the comparison, in constant time.
 *
 * Right: both tries are given back (what may fail next, a password, is not the
 * code's doing) and the code's hash returned — the acceptance spends it with
 * the link. Wrong: refused, the link untouched.
 */
export async function checkInvitationCode(
  invitations: Pick<InvitationRepositoryPort, 'spendCodeTry' | 'giveBackCodeTry' | 'spendAddressCodeTry' | 'giveBackAddressCodeTry'>,
  codes: Pick<InvitationCodes, 'matches' | 'addressKey'>,
  invitation: { id: string },
  account: { organizationId: string; email: string },
  code: string,
): Promise<string> {
  const at = new Date();
  const stored = await invitations.spendCodeTry(invitation.id, at, INVITATION_CODE.maxAttempts);
  if (!stored) {
    codes.matches(invitation.id, code, null);
    throw new InvalidInvitationCodeException();
  }
  // Counted for the inviting company only: another's tries never weigh here.
  const address = { organizationId: account.organizationId, key: codes.addressKey(account.email) };
  if (!(await invitations.spendAddressCodeTry(address, at, { max: INVITATION_CODE.perAddress, windowMs: INVITATION_CODE.perAddressWindowMs }))) {
    throw new TooManyInvitationCodeTriesException();
  }
  if (!codes.matches(invitation.id, code, stored)) {
    throw new InvalidInvitationCodeException();
  }
  await invitations.giveBackCodeTry(invitation.id, stored);
  await invitations.giveBackAddressCodeTry(address);
  return stored;
}
