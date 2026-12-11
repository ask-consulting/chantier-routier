import { describe, expect, it } from 'vitest';
import { baseGrant, Permission, UserRole, type IAccessGrant, type IDaoProposal, type IValidateDaoImport } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { UnknownWorksiteClientException } from '../../worksite/domain/exceptions/worksite.exceptions';
import {
  DaoImportAlreadyValidatedException,
  DaoImportDuplicateNumberException,
  DaoImportForbiddenException,
  DaoImportNotReadyException,
  DaoImportPricesNeedBudgetException,
  DaoImportRequestIdTakenException,
  DaoWorksiteCodeTakenException,
} from '../domain/dao-import.exceptions';
import type { DaoImportPort, DaoImportRecord, DaoValidationOutcome, DaoValidationWrite } from '../domain/dao-import.port';
import { validationDigest } from '../domain/dao-validation';
import { ValidateDaoImportCommand, ValidateDaoImportHandler } from './dao-validation.handlers';

const ADMIN = { id: 'u-admin', organizationId: 'org-1', grant: baseGrant(UserRole.ADMIN, 'all') };
const MAKER = { ...ADMIN, id: 'u-maker', grant: { accesses: [{ allWorksites: true, worksiteIds: [], permissions: [Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE] }] } as IAccessGrant };
const ONE_SITE = { ...ADMIN, grant: { accesses: [{ allWorksites: false, worksiteIds: ['w'], permissions: [Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE] }] } as IAccessGrant };

const PRICED: IDaoProposal = {
  lots: [],
  facts: {},
  amountExclTax: null,
  sections: [],
  items: [
    { section: null, number: '1', label: 'Déblai', unit: 'm3', contractQuantity: 1, unitPrice: 500, source: null },
    { section: null, number: '2', label: 'Remblai', unit: 'm3', contractQuantity: 1, unitPrice: null, source: null },
  ],
  printedTotals: { exclTax: null, vat: null, inclTax: null },
};
const UNPRICED: IDaoProposal = { ...PRICED, items: PRICED.items.map((item) => ({ ...item, unitPrice: null })) };
const BODY: IValidateDaoImport = { requestId: 'k-1', version: 2, worksiteName: 'RN7', worksiteCode: 'AO-1' };

function aDraft(over: Partial<DaoImportRecord> = {}): DaoImportRecord {
  return {
    id: 'd-1', createdById: 'u-admin', createdByName: 'Amel Test', status: 'ready', failure: null, attempts: 1, lot: null, proposal: PRICED, itemCount: 2,
    worksiteId: null, validatedAt: null, validateRequestId: null, validateDigest: null, version: 2, createdAt: new Date(), files: [], ...over,
  };
}

function port(record: DaoImportRecord | null, outcome: DaoValidationOutcome | null = { worksiteId: 'w-new' }) {
  const writes: DaoValidationWrite[] = [];
  const drafts = { find: async () => record, validate: async (write: DaoValidationWrite) => (writes.push(write), outcome) } as unknown as DaoImportPort;
  return { handler: new ValidateDaoImportHandler(drafts), writes };
}
const run = (handler: ValidateDaoImportHandler, caller = ADMIN, body = BODY) => handler.execute(new ValidateDaoImportCommand(caller, 'd-1', body));

describe('validating a tender file’s draft', () => {
  it('writes the worksite asked, by the author’s draft for whoever cannot see them all', async () => {
    const { handler, writes } = port(aDraft({ proposal: UNPRICED }));
    expect(await run(handler, MAKER, { ...BODY, clientId: 'c-1' })).toEqual({ worksiteId: 'w-new' });
    expect(writes[0]).toMatchObject({
      id: 'd-1', createdById: null, organizationId: 'org-1', userId: 'u-maker', requestId: 'k-1', version: 2,
      digest: validationDigest({ ...BODY, clientId: 'c-1' }), worksite: { code: 'AO-1', name: 'RN7', clientId: 'c-1' },
    });
    expect(writes[0]!.plan.lines).toHaveLength(2);
  });

  it('refuses without the right to make a worksite everywhere, and answers 404 out of reach — nothing written', async () => {
    const { handler, writes } = port(null);
    await expect(run(handler, ONE_SITE)).rejects.toBeInstanceOf(DaoImportForbiddenException);
    await expect(run(handler)).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(writes).toEqual([]);
  });

  it('answers the worksite made before to the same key and body, before any other check', async () => {
    const made = aDraft({ status: 'ready', worksiteId: 'w-old', validateRequestId: 'k-1', validateDigest: validationDigest(BODY), version: 9 });
    const { handler, writes } = port(made);
    expect(await run(handler, MAKER)).toEqual({ worksiteId: 'w-old' });
    expect(writes).toEqual([]);
  });

  it('refuses a draft validated, a key reused, a draft not ready, one changed meanwhile', async () => {
    await expect(run(port(aDraft({ worksiteId: 'w-old', validateRequestId: 'k-0' })).handler)).rejects.toBeInstanceOf(DaoImportAlreadyValidatedException);
    await expect(run(port(aDraft({ worksiteId: 'w-old', validateRequestId: 'k-1', validateDigest: 'x' })).handler)).rejects.toBeInstanceOf(DaoImportRequestIdTakenException);
    await expect(run(port(aDraft({ status: 'reading', proposal: null })).handler)).rejects.toBeInstanceOf(DaoImportNotReadyException);
    await expect(run(port(aDraft({ version: 3 })).handler)).rejects.toBeInstanceOf(StaleEditException);
  });

  it('refuses prices unseen, then a line number twice — nothing written', async () => {
    const { handler, writes } = port(aDraft());
    await expect(run(handler, MAKER)).rejects.toBeInstanceOf(DaoImportPricesNeedBudgetException);
    const twice = port(aDraft({ proposal: { ...UNPRICED, items: [UNPRICED.items[0]!, { ...UNPRICED.items[1]!, number: '1' }] } }));
    const refused = (await run(twice.handler, MAKER).catch((error: unknown) => error)) as DaoImportDuplicateNumberException;
    expect(refused).toBeInstanceOf(DaoImportDuplicateNumberException);
    expect(refused.fieldErrors![0]).toMatchObject({ field: 'items', params: { indexes: [[0, 1]] } });
    expect([...writes, ...twice.writes]).toEqual([]);
  });

  it('says what the transaction found: a code taken, a client unknown, the draft gone or changed meanwhile, or made by the same key', async () => {
    const outcomes: [DaoValidationOutcome | null, unknown][] = [
      [{ refused: 'codeTaken' }, DaoWorksiteCodeTakenException],
      [{ refused: 'unknownClient' }, UnknownWorksiteClientException],
      [{ refused: 'alreadyValidated' }, DaoImportAlreadyValidatedException],
      [{ refused: 'stale' }, StaleEditException],
      [null, ResourceNotFoundException],
    ];
    for (const [outcome, error] of outcomes) {
      await expect(run(port(aDraft(), outcome).handler)).rejects.toBeInstanceOf(error);
    }
    expect(await run(port(aDraft(), { replay: 'w-old' }).handler)).toEqual({ worksiteId: 'w-old' });
  });
});
