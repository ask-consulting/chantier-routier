import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { RequestInvitationCodeCommand } from '../../application/commands/request-invitation-code.command';
import { GetInvitationQuery } from '../../application/queries/get-invitation.query';
import { InvitationTokenDto } from '../dto/invitation-token.dto';
import { AuthController } from './auth.controller';

/**
 * #145: the invitation's link travels in the body. An address is written to
 * the access logs of every proxy and host on the way; a body is not.
 */
describe('the invitation’s link, in the body (#145)', () => {
  const route = (handler: keyof AuthController) => {
    const method = AuthController.prototype[handler] as unknown as object;
    return { method: Reflect.getMetadata(METHOD_METADATA, method) as RequestMethod, path: Reflect.getMetadata(PATH_METADATA, method) as string };
  };

  it('asks for the preview and the code by POST, with no token in the path', () => {
    expect(route('previewInvitation')).toEqual({ method: RequestMethod.POST, path: 'invitation/preview' });
    expect(route('sendInvitationCode')).toEqual({ method: RequestMethod.POST, path: 'invitation/code' });
  });

  it('passes the token from the body on, unchanged', async () => {
    const commandBus = { execute: vi.fn(async () => undefined) };
    const queryBus = { execute: vi.fn(async () => ({ firstName: 'A', lastName: 'B', email: 'a@b.tn', organizationName: 'C' })) };
    const controller = new AuthController(commandBus as never, queryBus as never);

    await controller.previewInvitation({ token: 'tok-1' });
    await controller.sendInvitationCode({ token: 'tok-1' });

    expect(queryBus.execute).toHaveBeenCalledWith(new GetInvitationQuery('tok-1'));
    expect(commandBus.execute).toHaveBeenCalledWith(new RequestInvitationCodeCommand('tok-1'));
  });

  it('refuses a body without a token, or with one far longer than any link', async () => {
    const wrong = async (body: object) => (await validate(plainToInstance(InvitationTokenDto, body))).map((error) => error.property);
    expect(await wrong({ token: 'tok-1' })).toEqual([]);
    expect(await wrong({})).toEqual(['token']);
    expect(await wrong({ token: '' })).toEqual(['token']);
    expect(await wrong({ token: 'x'.repeat(513) })).toEqual(['token']);
  });
});
