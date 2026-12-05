import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { Permission } from '@chantia/shared';
import { SaveAccessProfileDto } from './access.dto';

const wrong = async (body: object): Promise<string[]> =>
  (await validate(plainToInstance(SaveAccessProfileDto, { permissions: [Permission.WORKSITE_READ], ...body }))).map((error) => error.property).sort();

/** A profile's name and description are read by every account manager, and shown on each account. */
describe('a profile’s name and description', () => {
  it('take Arabic and Latin text, the description over lines', async () => {
    expect(await wrong({ name: 'مراقب الجودة', description: 'Lit le chantier.\nVise les attachements.' })).toEqual([]);
  });

  it('refuse a text-direction mark or a control character', async () => {
    expect(await wrong({ name: 'Secr\u202Etaire', description: 'Lit\u0000' })).toEqual(['description', 'name']);
    expect(await wrong({ name: 'Chef\nde chantier' })).toEqual(['name']);
    expect(await wrong({ name: '   ' })).toEqual(['name']);
  });

  it('keep the description optional, and clearable', async () => {
    expect(await wrong({ name: 'Secrétaire', description: null })).toEqual([]);
    expect(await wrong({ name: 'Secrétaire' })).toEqual([]);
  });
});
