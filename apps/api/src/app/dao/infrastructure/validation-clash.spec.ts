import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { validationClash } from './validation-clash';

const clash = (meta: Record<string, unknown> | undefined, code = 'P2002') => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code, clientVersion: 'test', meta });

describe('validationClash', () => {
  it.each([
    ['the columns on their model — what a partial index gives', { modelName: 'Worksite', target: ['organization_id', 'code'] }, 'codeTaken'],
    ['the columns on their model', { modelName: 'DaoImport', target: ['organization_id', 'validate_request_id'] }, 'requestIdTaken'],
    ['the index named in target', { target: 'uq_worksites_organization_id_code' }, 'codeTaken'],
    ['the index named in target', { target: 'uq_dao_imports_organization_id_validate_request_id' }, 'requestIdTaken'],
    ['the index named as the constraint', { constraint: 'uq_worksites_organization_id_code' }, 'codeTaken'],
    ['the index named as the constraint', { constraint: 'uq_dao_imports_organization_id_validate_request_id' }, 'requestIdTaken'],
  ] as const)('%s: %j', (_form, meta, refused) => {
    expect(validationClash(clash(meta))).toBe(refused);
  });

  it.each([
    ['the same columns on another model', { modelName: 'Equipment', target: ['organization_id', 'code'] }],
    ['a column more', { modelName: 'Worksite', target: ['organization_id', 'code', 'deleted_at'] }],
    ['another index whose name holds « code »', { target: 'uq_equipment_organization_id_code' }],
    ['a name that holds the key', { target: 'uq_dao_imports_organization_id_validate_request_id_old' }],
    ['the key in another field', { message: 'validate_request_id "code"' }],
    ['no meta', undefined],
  ] as const)('none of theirs: %s', (_case, meta) => {
    expect(validationClash(clash(meta as Record<string, unknown> | undefined))).toBeNull();
  });

  it('another error, or another code, is not one', () => {
    expect(validationClash(clash({ target: 'uq_worksites_organization_id_code' }, 'P2003'))).toBeNull();
    expect(validationClash(new Error('uq_worksites_organization_id_code'))).toBeNull();
  });
});
