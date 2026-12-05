import { InvalidInvitationCodeException } from '../../domain/exceptions/identity.exceptions';
import { InvitationRepositoryPort } from '../../domain/ports/invitation-repository.port';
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
  codes: Pick<InvitationCodes, 'matches'>,
  invitationId: string,
  code: string,
): Promise<string> {
  const stored = await invitations.spendCodeTry(invitationId, new Date(), INVITATION_CODE.maxAttempts);
  if (!stored || !codes.matches(invitationId, code, stored)) {
    throw new InvalidInvitationCodeException();
  }
  await invitations.giveBackCodeTry(invitationId, stored);
  return stored;
}
