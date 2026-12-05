import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GetInvitationsDto } from './get-invitations.dto';
import { GetUsersDto } from './get-users.dto';

/** Sorting the accounts: a list of keys, not any column — the person's password is not one. */
describe('GetUsersDto.sortField', () => {
  const errors = async (sortField: string) =>
    (await validate(plainToInstance(GetUsersDto, { sortField }))).map((error) => error.property);

  it('takes a key of the list', async () => {
    expect(await errors('lastName')).toEqual([]);
    expect(await errors('createdAt')).toEqual([]);
  });

  it('refuses a column outside it, or a relation, with a 400 rather than a 500', async () => {
    expect(await errors('passwordHash')).toEqual(['sortField']);
    expect(await errors('person')).toEqual(['sortField']);
  });
});

/** An offset past what the database takes answered 500: both halves of it are bounded now. */
describe.each([
  ['GetUsersDto', GetUsersDto],
  ['GetInvitationsDto', GetInvitationsDto],
] as const)('%s paging', (_name, Dto) => {
  const errors = async (query: Record<string, string>) =>
    (await validate(plainToInstance(Dto, query))).map((error) => error.property);

  it('takes the pages and sizes a screen asks for', async () => {
    expect(await errors({ page: '1', limit: '20' })).toEqual([]);
    expect(await errors({ page: '10000', limit: '100' })).toEqual([]);
  });

  it('refuses a page or a size past its bound, with a 400 rather than a 500', async () => {
    expect(await errors({ page: '1e18' })).toEqual(['page']);
    expect(await errors({ page: '10001' })).toEqual(['page']);
    expect(await errors({ limit: '1e18' })).toEqual(['limit']);
    expect(await errors({ limit: '101' })).toEqual(['limit']);
  });
});
