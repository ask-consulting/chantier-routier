import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { AcceptInvitationDto } from './accept-invitation.dto';
import { InviteUserDto } from './invite-user.dto';
import { RegisterDto } from './register.dto';
import { UpdateUserDto } from './update-user.dto';

/**
 * Every DTO that sets a person's name holds it to @PersonName() (#132): a
 * name typed by the person, or for them, is read by every company they work for.
 */
describe.each([
  ['AcceptInvitationDto', AcceptInvitationDto],
  ['InviteUserDto', InviteUserDto],
  ['RegisterDto', RegisterDto],
  ['UpdateUserDto', UpdateUserDto],
] as const)('%s names', (_name, Dto) => {
  const fieldsWrong = async (firstName: string, lastName: string) =>
    (await validate(plainToInstance(Dto as new () => object, { firstName, lastName })))
      .map((error) => error.property)
      .filter((property) => property === 'firstName' || property === 'lastName')
      .sort();

  it('takes an Arabic name', async () => {
    expect(await fieldsWrong('محمد', 'بن صالح')).toEqual([]);
  });

  it('refuses a text-direction mark, NUL or a line break', async () => {
    expect(await fieldsWrong('Ali\u202E', 'Ben\u0000')).toEqual(['firstName', 'lastName']);
    expect(await fieldsWrong('Ali\nBen', 'Salah')).toEqual(['firstName']);
  });
});
