import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CONTRACT_IMPORT_LIMITS } from '@chantia/shared';
import { PutDaoProposalDto } from './dao-proposal.dto';

/** As the global pipe validates: a field the DTO does not declare is refused. */
const errorsOn = (body: object) => validateSync(plainToInstance(PutDaoProposalDto, body), { whitelist: true, forbidNonWhitelisted: true }).map((error) => error.property);
const body = { version: 1, facts: {}, sections: [], items: [] };

describe('a tender’s proposal corrected, as sent (docs/29)', () => {
  it('takes a version from 1 to what the column holds, and a 400 past it, never a database error', () => {
    expect(errorsOn(body)).toEqual([]);
    expect(errorsOn({ ...body, version: 2_147_483_647 })).toEqual([]);
    expect(errorsOn({ ...body, version: 2_147_483_648 })).toEqual(['version']);
    expect(errorsOn({ ...body, version: 0 })).toEqual(['version']);
    expect(errorsOn({ ...body, version: 1.5 })).toEqual(['version']);
  });

  it('takes the shape only — lists within the schedule’s bounds, an amount or none — and nothing undeclared', () => {
    expect(errorsOn({ ...body, amountExclTax: null })).toEqual([]);
    expect(errorsOn({ ...body, facts: [] })).toEqual(['facts']);
    expect(errorsOn({ ...body, items: Array.from({ length: CONTRACT_IMPORT_LIMITS.rows + 1 }, () => ({})) })).toEqual(['items']);
    expect(errorsOn({ ...body, sections: Array.from({ length: CONTRACT_IMPORT_LIMITS.sections + 1 }, () => ({})) })).toEqual(['sections']);
    expect(errorsOn({ ...body, lots: ['Lot 9'] })).toEqual(['lots']);
  });
});
