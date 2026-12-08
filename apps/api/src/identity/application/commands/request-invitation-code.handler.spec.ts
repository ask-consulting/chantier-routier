import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvitationIssuer } from '../services/invitation-issuer.service';
import { RequestInvitationCodeCommand } from './request-invitation-code.command';
import { RequestInvitationCodeHandler } from './request-invitation-code.handler';

/** « Send me the code »: the same answer, at once, whatever the link (#126). */
describe('RequestInvitationCodeHandler', () => {
  afterEach(() => vi.restoreAllMocks());

  it('answers before the work is done — a good link and a dead one cost the same', async () => {
    let finish: () => void = () => undefined;
    const sendCode = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const handler = new RequestInvitationCodeHandler({ sendCode } as unknown as InvitationIssuer);

    await expect(handler.execute(new RequestInvitationCodeCommand('the-token'))).resolves.toBeUndefined();
    expect(sendCode).toHaveBeenCalledWith('the-token');
    finish();
  });

  it('never fails the request, and logs a failure without the link', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const sendCode = vi.fn(async () => {
      throw new Error('database down while reading the-token');
    });
    const handler = new RequestInvitationCodeHandler({ sendCode } as unknown as InvitationIssuer);

    await expect(handler.execute(new RequestInvitationCodeCommand('the-token'))).resolves.toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));

    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).not.toContain('the-token');
  });
});
