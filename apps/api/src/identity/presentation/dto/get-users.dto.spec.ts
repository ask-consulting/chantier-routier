import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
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
