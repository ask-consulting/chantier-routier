import { InvalidInvitationCodeException } from '../../domain/exceptions/identity.exceptions';
import { InvitationRepositoryPort } from '../../domain/ports/invitation-repository.port';
import { UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { INVITATION_CODE, InvitationCodes } from './invitation-code.service';

/**
 * The code given with an acceptance (#126), checked: a try taken first —
 * tries made at once cannot exceed the limit — then compared in constant
 * time. Right, the try is given back (what may fail next, a password, is not
 * the code's doing) and the code's hash returned: the acceptance spends it
 * with the link, on the condition it is still that one. Wrong, expired or
 * spent: refused, the link untouched.
 */
export async function checkInvitationCode(
  invitations: Pick<InvitationRepositoryPort, 'spendCodeTry' | 'giveBackCodeTry'>,
  users: Pick<UserRepositoryPort, 'spendAccountCodeTry' | 'giveBackAccountCodeTry'>,
  codes: Pick<InvitationCodes, 'matches'>,
  invitation: { id: string },
  account: { id: string; organizationId: string },
  code: string,
): Promise<string> {
  const at = new Date();
  // The account's allowance first — it outlives a resend and a new
  // invitation — then the code's own tries.
  if (!(await users.spendAccountCodeTry(account, at, { max: INVITATION_CODE.perAccount, windowMs: INVITATION_CODE.perAccountWindowMs }))) {
    codes.matches(invitation.id, code, null);
    throw new InvalidInvitationCodeException();
  }
  const stored = await invitations.spendCodeTry(invitation.id, at, INVITATION_CODE.maxAttempts);
  if (!stored || !codes.matches(invitation.id, code, stored)) {
    throw new InvalidInvitationCodeException();
  }
  // Right: neither try counts — what may fail next is not the code's doing.
  await invitations.giveBackCodeTry(invitation.id, stored);
  await users.giveBackAccountCodeTry(account);
  return stored;
}
