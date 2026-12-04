import { ArgumentMetadata } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { SetUserAccessesDto } from '../../access/presentation/access.dto';
import { UpdateWorksiteMembersDto } from '../../planning/presentation/dto/worksite-plan.dto';
import { UuidPipe } from './uuid';

/**
 * An id written in capitals is the same row to Postgres and another string to
 * the code: on the way in, every id is lower-cased — route parameters and
 * bodies — so the two never disagree on who is who.
 */
const UPPER = 'A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D';
const LOWER = UPPER.toLowerCase();

describe('ids on the way in', () => {
  it('a route parameter: validated, then lower-cased', async () => {
    const pipe = new UuidPipe();
    await expect(pipe.transform(UPPER, { type: 'param' } as ArgumentMetadata)).resolves.toBe(LOWER);
    await expect(pipe.transform('not-a-uuid', { type: 'param' } as ArgumentMetadata)).rejects.toThrow();
  });

  it('the members of a worksite: each id lower-cased', async () => {
    const dto = plainToInstance(UpdateWorksiteMembersDto, { members: [{ userId: UPPER, profileId: UPPER }] });
    expect(await validate(dto)).toEqual([]);
    expect(dto.members[0]).toMatchObject({ userId: LOWER, profileId: LOWER });
  });

  it('a person’s accesses: the profile and every worksite lower-cased', async () => {
    const dto = plainToInstance(SetUserAccessesDto, {
      accesses: [{ profileId: UPPER, allWorksites: false, worksiteIds: [UPPER, LOWER] }],
    });
    expect(await validate(dto)).toEqual([]);
    expect(dto.accesses[0]).toMatchObject({ profileId: LOWER, worksiteIds: [LOWER, LOWER] });
  });
});
