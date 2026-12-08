import { ExecutionContext, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_QUANTITY_MAX, CONTRACT_UNIT_PRICE_MAX, ContractItemOrigin, PLAN_EDIT_ERRORS, IAccessGrant, IContractItem, IQuantityEntry, ITaskContractItem, Permission, EXTERNAL_PERMISSIONS, UserRole } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { quantityDigest } from '../domain/quantity-entry';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import { AUTH_USER_KEY } from '@shared/auth/authenticated-user';
import { PermissionsGuard } from '@shared/auth/permissions.guard';
import {
  CorrectQuantityHandler,
  CreateContractItemHandler,
  DeleteContractItemHandler,
  GetContractItemsHandler,
  GetContractSectionsHandler,
  GetLinearViewHandler,
  GetQuantitiesHandler,
  GetQuantityCorrectionsHandler,
  GetTaskContractItemsHandler,
  RecordQuantityHandler,
  SetTaskContractItemsHandler,
  SetTaskOwnMeasureHandler,
  UpdateContractItemHandler,
} from '../application/contract.handlers';
import {
  CorrectQuantityCommand,
  CreateContractItemCommand,
  DeleteContractItemCommand,
  GetContractItemsQuery,
  GetContractSectionsQuery,
  GetLinearViewQuery,
  GetQuantitiesQuery,
  GetQuantityCorrectionsQuery,
  GetTaskContractItemsQuery,
  RecordQuantityCommand,
  SetTaskContractItemsCommand,
  SetTaskOwnMeasureCommand,
  UpdateContractItemCommand,
} from '../application/contract.messages';
import {
  ContractItemInStatementException,
  ContractItemInUseException,
  ContractItemMeasuredException,
  DuplicateContractItemShareException,
  InvalidQuantityEntryException,
  PriceWithoutBudgetException,
  QuantityClientIdTakenException,
  TaskNotLeafException,
  InvalidShareStretchException,
  UnknownContractItemException,
  WorksiteCompletedException,
} from '../domain/contract.exceptions';
import { ContractPort, OwnMeasureOutcome } from '../domain/contract.port';
import { ContractController } from './contract.controller';

/**
 * The controller wired to the real handlers over a fake port. The rule that
 * matters most: **a foreman reads what the contract asks of each task, never
 * what it pays** — on every route that returns an item or a share.
 */

const item: IContractItem = {
  id: 'ci-1',
  worksiteId: 'ws-1',
  number: '3.2.1',
  label: 'Couche de base en grave concassée',
  unit: 'm3',
  unitPrice: 42_000,
  contractQuantity: 1850,
  contractValue: 77_700_000,
  origin: ContractItemOrigin.CONTRACT,
  position: 1,
  allocated: 600,
  overAllocated: false,
  done: 230,
  sectionId: null,
};
const share: ITaskContractItem = {
  id: 's-1',
  taskId: 't-1',
  contractItemId: 'ci-1',
  number: '3.2.1',
  label: 'Couche de base en grave concassée',
  unit: 'm3',
  plannedQuantity: 600,
  plannedPkStartM: null,
  plannedPkEndM: null,
  dailyRate: null,
  done: 230,
  unitPrice: 42_000,
  plannedValue: 25_200_000,
  section: null,
  ownMeasure: false,
};

const entry: IQuantityEntry = {
  id: 'q-1',
  worksiteId: 'ws-1',
  taskId: 't-1',
  contractItemId: 'ci-1',
  taskContractItemId: 's-1',
  doneOn: '2026-12-04',
  quantity: 230,
  pkStartM: 1200,
  pkEndM: 1650,
  note: null,
  enteredById: 'u-1',
  createdAt: '2026-12-04T09:00:00.000Z',
  corrections: 0,
};
const entryRef = { id: 'e-1', taskId: 't-1', worksiteCompleted: false, worksiteStartsOn: '2026-01-01' };
const shareRef = {
  id: 's-1',
  taskId: 't-1',
  contractItemId: 'ci-1',
  worksiteId: 'ws-1',
  worksiteCompleted: false,
  worksiteStartsOn: '2026-01-01',
};

const port = {
  listItems: vi.fn(async (..._args: unknown[]) => [item]),
  listSections: vi.fn(async (..._args: unknown[]) => [{ id: 's-1', number: 'A', label: 'Chaussées', position: 1 }]),
  findItem: vi.fn(async (..._args: unknown[]): Promise<IContractItem | null> => item),
  createItem: vi.fn(async (..._args: unknown[]) => item),
  updateItem: vi.fn(async (..._args: unknown[]): Promise<IContractItem | null> => item),
  deleteItem: vi.fn(async (..._args: unknown[]): Promise<'deleted' | 'linked' | 'inStatement' | 'missing'> => 'deleted'),
  findTask: vi.fn(async (..._args: unknown[]): Promise<{ worksiteId: string; isLeaf: boolean } | null> => ({
    worksiteId: 'ws-1',
    isLeaf: true,
  })),
  currentItemIds: vi.fn(async (..._args: unknown[]) => new Set(['ci-1'])),
  taskShares: vi.fn(async (..._args: unknown[]) => [share]),
  replaceShares: vi.fn(async (..._args: unknown[]) => [share]),
  setOwnMeasure: vi.fn(async (..._args: unknown[]): Promise<OwnMeasureOutcome> => 'written'),
  findShare: vi.fn(async (..._args: unknown[]): Promise<typeof shareRef | null> => shareRef),
  recordQuantity: vi.fn(async (..._args: unknown[]): Promise<IQuantityEntry> => entry),
  findQuantityByClientId: vi.fn(async (..._args: unknown[]): Promise<{ entry: IQuantityEntry; enteredById: string; requestDigest: string | null } | null> => null),
  listQuantities: vi.fn(async (..._args: unknown[]) => [entry]),
  itemNumbers: vi.fn(async (..._args: unknown[]) => new Set<string>()),
  sectionLabels: vi.fn(async (..._args: unknown[]) => new Map<string, string>()),
  createItems: vi.fn(async (..._args: unknown[]) => ({ created: 0, sections: 0 })),
  findEntry: vi.fn(async (..._args: unknown[]): Promise<typeof entryRef | null> => entryRef),
  correctQuantity: vi.fn(async (..._args: unknown[]) => entry),
  listCorrections: vi.fn(async (..._args: unknown[]) => []),
  linearView: vi.fn(async (_organizationId: string, worksiteId: string, page: number, limit: number) => ({
    worksiteId,
    extent: null,
    layers: [],
    total: 0,
    page,
    limit,
  })),
} satisfies ContractPort;

/** Identity's names of the company's active accounts. */
const accounts = {
  activeNames: vi.fn(async (ids: readonly string[]) =>
    [{ id: 'u-2', firstName: 'Karim', lastName: 'Jaziri' }].filter((account) => ids.includes(account.id)),
  ),
};

function controller(): ContractController {
  const handlers = new Map<unknown, { execute: (message: never) => Promise<unknown> }>([
    [GetContractItemsQuery, new GetContractItemsHandler(port)],
    [GetContractSectionsQuery, new GetContractSectionsHandler(port)],
    [CreateContractItemCommand, new CreateContractItemHandler(port)],
    [UpdateContractItemCommand, new UpdateContractItemHandler(port)],
    [DeleteContractItemCommand, new DeleteContractItemHandler(port)],
    [GetTaskContractItemsQuery, new GetTaskContractItemsHandler(port)],
    [SetTaskContractItemsCommand, new SetTaskContractItemsHandler(port)],
    [SetTaskOwnMeasureCommand, new SetTaskOwnMeasureHandler(port)],
    [RecordQuantityCommand, new RecordQuantityHandler(port)],
    [GetQuantitiesQuery, new GetQuantitiesHandler(port)],
    [CorrectQuantityCommand, new CorrectQuantityHandler(port, accounts)],
    [GetQuantityCorrectionsQuery, new GetQuantityCorrectionsHandler(port)],
    [GetLinearViewQuery, new GetLinearViewHandler(port)],
  ]);
  const bus = { execute: (message: object) => handlers.get(message.constructor)!.execute(message as never) };
  return new ContractController(bus as unknown as QueryBus, bus as unknown as CommandBus);
}

/** The reply, as Fastify hands it: its status set to 200 for an entry given back. */
const reply = { status: vi.fn() };
const record = (organizationId: string, userId: string, shareId: string, data: Parameters<ContractController['record']>[3]) =>
  controller().record(organizationId, userId, shareId, data, reply as never);

const grant = (permissions: Permission[]): IAccessGrant => ({
  accesses: [{ permissions, allWorksites: false, worksiteIds: ['ws-1'] }],
});
const foreman = grant([Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE]);
const manager = grant([Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE, Permission.BUDGET_READ]);
const newItem = { number: '3.2.1', label: 'Grave', unit: 'm3', unitPrice: 42_000, contractQuantity: 1850 };
const shares = { items: [{ contractItemId: 'ci-1', plannedQuantity: 600 }] };

const itemRoutes = {
  list: (g: IAccessGrant) => controller().list(g, 'ws-1').then((items) => items[0]!),
  update: (g: IAccessGrant) => controller().update('org-1', g, 'ci-1', { label: 'Grave 0/31,5' }),
};
const shareRoutes = {
  tasks: (g: IAccessGrant) => controller().tasks(g, 't-1').then((list) => list[0]!),
  link: (g: IAccessGrant) => controller().link('org-1', g, 't-1', shares).then((list) => list[0]!),
};

beforeEach(() => vi.clearAllMocks());

describe('ContractController — money', () => {
  it.each(Object.keys(itemRoutes) as (keyof typeof itemRoutes)[])('%s: a foreman gets the quantities, no price', async (route) => {
    const shown = await itemRoutes[route](foreman);
    expect(shown).not.toHaveProperty('unitPrice');
    expect(shown).not.toHaveProperty('contractValue');
    expect(shown).toMatchObject({ contractQuantity: 1850, allocated: 600 });
  });

  it.each(Object.keys(shareRoutes) as (keyof typeof shareRoutes)[])('%s: a foreman gets his share, no price', async (route) => {
    const shown = await shareRoutes[route](foreman);
    expect(shown).not.toHaveProperty('unitPrice');
    expect(shown).not.toHaveProperty('plannedValue');
    expect(shown.plannedQuantity).toBe(600);
  });

  it.each([...Object.keys(itemRoutes), ...Object.keys(shareRoutes)])('%s: budget:read on the worksite shows the prices', async (route) => {
    const run = { ...itemRoutes, ...shareRoutes }[route as keyof typeof itemRoutes];
    expect(await run(manager)).toHaveProperty('unitPrice', 42_000);
  });

  it('reads the chapters of a worksite’s schedule, in order', async () => {
    expect(await controller().sections('w-1')).toEqual([{ id: 's-1', number: 'A', label: 'Chaussées', position: 1 }]);
    expect(port.listSections).toHaveBeenCalledWith('w-1');
  });

  it('create: returns the item it wrote, prices and all, to whoever may write one', async () => {
    expect(await controller().create('org-1', manager, 'ws-1', newItem)).toHaveProperty('contractValue', 77_700_000);
  });

  it('withholds the prices when budget:read covers another worksite only', async () => {
    const elsewhere: IAccessGrant = {
      accesses: [
        { permissions: [Permission.CONTRACT_READ], allWorksites: false, worksiteIds: ['ws-1'] },
        { permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['ws-2'] },
      ],
    };
    expect(await itemRoutes.list(elsewhere)).not.toHaveProperty('unitPrice');
    expect(await shareRoutes.tasks(elsewhere)).not.toHaveProperty('unitPrice');
  });

  it('refuses a price from whoever may not see prices — on creation and on change alike', async () => {
    const refused = controller().create('org-1', foreman, 'ws-1', newItem);
    await expect(refused).rejects.toBeInstanceOf(PriceWithoutBudgetException);
    await expect(refused).rejects.toMatchObject({ kind: 'forbidden' });
    await expect(controller().update('org-1', foreman, 'ci-1', { label: 'Grave', unitPrice: 1 })).rejects.toBeInstanceOf(
      PriceWithoutBudgetException,
    );
    expect(port.createItem).not.toHaveBeenCalled();
    expect(port.updateItem).not.toHaveBeenCalled();

    await controller().update('org-1', manager, 'ci-1', { unitPrice: 43_000 });
    expect(port.updateItem.mock.calls[0]?.[2]).toEqual({ unitPrice: 43_000 });
  });

  it('lets whoever may not see prices add an item, at 0 — a price to enter', async () => {
    const { unitPrice: _price, ...unpriced } = newItem;
    const shown = await controller().create('org-1', foreman, 'ws-1', unpriced);
    expect(port.createItem).toHaveBeenCalledWith('org-1', 'ws-1', { ...unpriced, unitPrice: 0 });
    expect(shown).not.toHaveProperty('unitPrice');
  });

  it('answers a change of quantity the same at any stored price', async () => {
    const answers: unknown[] = [];
    for (const unitPrice of [1, CONTRACT_UNIT_PRICE_MAX]) {
      port.findItem.mockResolvedValueOnce({ ...item, unitPrice });
      port.updateItem.mockResolvedValueOnce({ ...item, unitPrice, contractQuantity: CONTRACT_QUANTITY_MAX });
      answers.push(await controller().update('org-1', foreman, 'ci-1', { contractQuantity: CONTRACT_QUANTITY_MAX }));
    }
    expect(answers[0]).toEqual(answers[1]);

    // Measured already: the same 409 at any price.
    for (const unitPrice of [1, CONTRACT_UNIT_PRICE_MAX]) {
      port.findItem.mockResolvedValueOnce({ ...item, unitPrice });
      port.updateItem.mockResolvedValueOnce(null);
      await expect(
        controller().update('org-1', foreman, 'ci-1', { contractQuantity: CONTRACT_QUANTITY_MAX }),
      ).rejects.toBeInstanceOf(ContractItemMeasuredException);
    }
  });
});

describe('ContractController — rules', () => {
  it('stores an item tidied', async () => {
    await controller().create('org-1', manager, 'ws-1', { ...newItem, number: ' 3.2.1 ', unit: ' m3' });
    expect(port.createItem).toHaveBeenCalledWith('org-1', 'ws-1', { ...newItem, number: '3.2.1', unit: 'm3' });
  });

  it('deletes an item no task relies on; refuses one a task does; 404 on nothing', async () => {
    await expect(controller().remove('ci-1')).resolves.toBeUndefined();
    port.deleteItem.mockResolvedValueOnce('linked');
    await expect(controller().remove('ci-1')).rejects.toBeInstanceOf(ContractItemInUseException);
    port.deleteItem.mockResolvedValueOnce('inStatement');
    await expect(controller().remove('ci-1')).rejects.toMatchObject({ kind: 'conflict', constructor: ContractItemInStatementException });
    port.deleteItem.mockResolvedValueOnce('missing');
    await expect(controller().remove('ci-1')).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('answers 404 on an item or a task that is not there', async () => {
    port.findItem.mockResolvedValueOnce(null);
    await expect(controller().update('org-1', manager, 'x', { label: 'a' })).rejects.toBeInstanceOf(ResourceNotFoundException);
    port.findTask.mockResolvedValueOnce(null);
    await expect(controller().tasks(manager, 'x')).rejects.toBeInstanceOf(ResourceNotFoundException);
    port.findTask.mockResolvedValueOnce(null);
    await expect(controller().link('org-1', manager, 'x', shares)).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('links items to a lowest line only, each once, of the task’s own worksite', async () => {
    port.findTask.mockResolvedValueOnce({ worksiteId: 'ws-1', isLeaf: false });
    await expect(controller().link('org-1', manager, 't-1', shares)).rejects.toBeInstanceOf(TaskNotLeafException);

    const twice = { items: [...shares.items, { contractItemId: 'ci-1', plannedQuantity: 1 }] };
    await expect(controller().link('org-1', manager, 't-1', twice)).rejects.toBeInstanceOf(
      DuplicateContractItemShareException,
    );

    const foreign = { items: [...shares.items, { contractItemId: 'ci-other', plannedQuantity: 1 }] };
    await expect(controller().link('org-1', manager, 't-1', foreign)).rejects.toBeInstanceOf(UnknownContractItemException);
    expect(port.currentItemIds).toHaveBeenLastCalledWith('ws-1', ['ci-1', 'ci-other']);
    expect(port.replaceShares).not.toHaveBeenCalled();

    await controller().link('org-1', manager, 't-1', shares);
    expect(port.replaceShares).toHaveBeenCalledWith('org-1', 't-1', shares.items);
  });

  it('gives a share a planned stretch with both ends, in order — or none', async () => {
    const oneEnd = { items: [{ contractItemId: 'ci-1', plannedQuantity: 600, plannedPkStartM: 1200 }] };
    await expect(controller().link('org-1', manager, 't-1', oneEnd)).rejects.toBeInstanceOf(InvalidShareStretchException);
    const backwards = { items: [{ contractItemId: 'ci-1', plannedQuantity: 600, plannedPkStartM: 1650, plannedPkEndM: 1200 }] };
    await expect(controller().link('org-1', manager, 't-1', backwards)).rejects.toBeInstanceOf(InvalidShareStretchException);
    expect(port.replaceShares).not.toHaveBeenCalled();

    const stretch = { items: [{ contractItemId: 'ci-1', plannedQuantity: 600, plannedPkStartM: 1200, plannedPkEndM: 1650 }] };
    await controller().link('org-1', manager, 't-1', stretch);
    expect(port.replaceShares).toHaveBeenCalledWith('org-1', 't-1', stretch.items);
  });

  it('reads the linear view a page at a time, 50 layers unless asked otherwise', async () => {
    await controller().linearView('org-1', 'ws-1', {});
    expect(port.linearView).toHaveBeenLastCalledWith('org-1', 'ws-1', 1, 50);
    await controller().linearView('org-1', 'ws-1', { page: 3, limit: 100 });
    expect(port.linearView).toHaveBeenLastCalledWith('org-1', 'ws-1', 3, 100);
  });

  it('freezes the price and the quantity of a measured item, never its words', async () => {
    await controller().update('org-1', manager, 'ci-1', { label: 'Grave 0/31,5' });
    expect(port.updateItem).toHaveBeenLastCalledWith('org-1', 'ci-1', { label: 'Grave 0/31,5' }, false);

    port.updateItem.mockResolvedValueOnce(null);
    await expect(controller().update('org-1', manager, 'ci-1', { contractQuantity: 2000 })).rejects.toBeInstanceOf(
      ContractItemMeasuredException,
    );
    expect(port.updateItem).toHaveBeenLastCalledWith('org-1', 'ci-1', { contractQuantity: 2000 }, true);
  });

  it('records a quantity on a share, by who entered it; 404 on a share that is not there', async () => {
    const done = { doneOn: '2026-12-04', quantity: 230, pkStartM: 1200, pkEndM: 1650 };
    await expect(record('org-1', 'u-1', 's-1', done)).resolves.toBe(entry);
    expect(port.recordQuantity).toHaveBeenCalledWith('org-1', shareRef, { ...done, note: null }, 'u-1', undefined);
    expect(reply.status).not.toHaveBeenCalled();

    await expect(record('org-1', 'u-1', 's-1', { ...done, pkEndM: 100 })).rejects.toBeInstanceOf(
      InvalidQuantityEntryException,
    );
    port.findShare.mockResolvedValueOnce({ ...shareRef, worksiteCompleted: true });
    await expect(record('org-1', 'u-1', 's-1', done)).rejects.toBeInstanceOf(WorksiteCompletedException);
    await expect(record('org-1', 'u-1', 's-1', { ...done, doneOn: '2020-01-01' })).rejects.toBeInstanceOf(
      InvalidQuantityEntryException,
    );
    port.findShare.mockResolvedValueOnce(null);
    await expect(record('org-1', 'u-1', 'x', done)).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  describe('sent under its clientId (IRecordQuantity)', () => {
    const KEY = 'a1b2c3d4-0000-4000-8000-000000000001';
    const done = { doneOn: '2026-12-04', quantity: 230, pkStartM: 1200, pkEndM: 1650, clientId: KEY };
    const digest = quantityDigest('s-1', done);
    beforeEach(() => reply.status.mockClear());

    it('records it once with its key and what the request said: 201', async () => {
      await expect(record('org-1', 'u-1', 's-1', done)).resolves.toBe(entry);
      expect(port.recordQuantity).toHaveBeenLastCalledWith('org-1', shareRef, expect.objectContaining({ quantity: 230 }), 'u-1', { clientId: KEY, requestDigest: digest });
      expect(reply.status).not.toHaveBeenCalled();
    });

    it('gives the same request back before any business check — a worksite completed since included: 200', async () => {
      port.findQuantityByClientId.mockResolvedValueOnce({ entry, enteredById: 'u-1', requestDigest: digest });
      port.findShare.mockClear();
      port.recordQuantity.mockClear();
      await expect(record('org-1', 'u-1', 's-1', done)).resolves.toBe(entry);
      expect(reply.status).toHaveBeenCalledWith(200);
      expect(port.findShare).not.toHaveBeenCalled();
      expect(port.recordQuantity).not.toHaveBeenCalled();
    });

    it('refuses the key used by another author, on another share or with another body — 409, nothing of that entry said', async () => {
      for (const [userId, shareId, body] of [
        ['u-2', 's-1', done],
        ['u-1', 's-2', done],
        ['u-1', 's-1', { ...done, quantity: 231 }],
      ] as const) {
        port.findQuantityByClientId.mockResolvedValueOnce({ entry, enteredById: 'u-1', requestDigest: digest });
        await expect(record('org-1', userId, shareId, body)).rejects.toBeInstanceOf(QuantityClientIdTakenException);
      }
    });

    it('gives back the entry another send of the same request wrote at the same time, and passes the clash on otherwise', async () => {
      port.recordQuantity.mockRejectedValueOnce(new QuantityClientIdTakenException());
      port.findQuantityByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce({ entry, enteredById: 'u-1', requestDigest: digest });
      await expect(record('org-1', 'u-1', 's-1', done)).resolves.toBe(entry);
      expect(reply.status).toHaveBeenCalledWith(200);

      port.recordQuantity.mockRejectedValueOnce(new QuantityClientIdTakenException());
      await expect(record('org-1', 'u-1', 's-1', done)).rejects.toBeInstanceOf(QuantityClientIdTakenException);
    });
  });

  it('corrects an entry with its reason and who did it, cancels at 0, and keeps the rules of a new one', async () => {
    const fixed = { doneOn: '2026-12-03', quantity: 0, reason: ' Doublon ' };
    await expect(controller().correct('org-1', 'u-2', 'e-1', fixed)).resolves.toBe(entry);
    expect(port.correctQuantity).toHaveBeenCalledWith(
      'org-1',
      entryRef,
      { doneOn: '2026-12-03', quantity: 0, pkStartM: null, pkEndM: null, reason: 'Doublon' },
      { id: 'u-2', label: 'Karim Jaziri' },
    );

    await expect(controller().correct('org-1', 'u-2', 'e-1', { ...fixed, reason: ' ' })).rejects.toBeInstanceOf(
      InvalidQuantityEntryException,
    );
    port.findEntry.mockResolvedValueOnce({ ...entryRef, worksiteCompleted: true });
    await expect(controller().correct('org-1', 'u-2', 'e-1', fixed)).rejects.toBeInstanceOf(
      WorksiteCompletedException,
    );
    port.findEntry.mockResolvedValueOnce(null);
    await expect(controller().correct('org-1', 'u-2', 'x', fixed)).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    // The name the company sees, never the email; deactivated meanwhile, nothing written.
    const calls = port.correctQuantity.mock.calls.length;
    await expect(controller().correct('org-1', 'gone', 'e-1', fixed)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(port.correctQuantity).toHaveBeenCalledTimes(calls);
  });

  it('lists an entry’s corrections; 404 on an entry that is not there', async () => {
    await expect(controller().corrections('e-1')).resolves.toEqual([]);
    expect(port.listCorrections).toHaveBeenCalledWith('e-1');
    port.findEntry.mockResolvedValueOnce(null);
    await expect(controller().corrections('x')).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('guards the corrections: quantity:correct to write, contract:read to read, on the entry’s worksite', () => {
    const reflector = new Reflector();
    const proto = ContractController.prototype;
    expect(reflector.get(PERMISSIONS_KEY, proto.correct)).toEqual([Permission.QUANTITY_CORRECT]);
    expect(reflector.get(PERMISSIONS_KEY, proto.corrections)).toEqual([Permission.CONTRACT_READ]);
    expect(reflector.get(WORKSITE_OF_KEY, proto.correct)).toMatchObject({ resource: 'quantityEntry' });
    expect(reflector.get(WORKSITE_OF_KEY, proto.corrections)).toMatchObject({ resource: 'quantityEntry' });
  });

  it('lists a worksite’s quantities, narrowed as asked', async () => {
    await controller().quantities('ws-1', { contractItemId: 'ci-1' });
    expect(port.listQuantities).toHaveBeenCalledWith('ws-1', { taskId: undefined, contractItemId: 'ci-1' });
  });

  it('guards the linear view with worksite:read and contract:read: an outside party is refused', async () => {
    const handler = ContractController.prototype.linearView;
    expect(new Reflector().get(PERMISSIONS_KEY, handler)).toEqual([Permission.WORKSITE_READ, Permission.CONTRACT_READ]);

    const worksiteId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const holding = (held: readonly Permission[]) => ({
      grantFor: vi.fn(async () => ({ accesses: [{ permissions: [...held], allWorksites: true, worksiteIds: [] }] })),
    });
    const locator = { worksiteOf: vi.fn(async () => worksiteId) };
    const context = () =>
      ({
        getHandler: () => handler,
        getClass: () => ContractController,
        switchToHttp: () => ({
          getRequest: () => ({ [AUTH_USER_KEY]: { id: 'u-1', role: UserRole.FOREMAN }, params: { worksiteId } }),
        }),
      }) as unknown as ExecutionContext;
    const guard = (held: readonly Permission[]) => new PermissionsGuard(new Reflector(), holding(held) as never, locator as never);

    await expect(guard([...EXTERNAL_PERMISSIONS]).canActivate(context())).rejects.toBeInstanceOf(ForbiddenException);
    // Without worksite:read, the worksite itself is not there for the caller.
    await expect(guard([Permission.CONTRACT_READ]).canActivate(context())).rejects.toBeInstanceOf(NotFoundException);
    await expect(guard([Permission.WORKSITE_READ, Permission.CONTRACT_READ]).canActivate(context())).resolves.toBe(true);
  });

  it.each([
    ['record', Permission.QUANTITY_RECORD, 'taskContractItem'],
    ['quantities', Permission.CONTRACT_READ, undefined],

    ['list', Permission.CONTRACT_READ, undefined],
    ['create', Permission.CONTRACT_MANAGE, undefined],
    ['update', Permission.CONTRACT_MANAGE, 'contractItem'],
    ['remove', Permission.CONTRACT_MANAGE, 'contractItem'],
    ['tasks', Permission.CONTRACT_READ, 'worksiteTask'],
    ['link', Permission.CONTRACT_MANAGE, 'worksiteTask'],
    // A task's own quantity: the planning's right, never the schedule's (docs/27).
    ['giveMeasure', Permission.WORKSITE_MANAGE, 'worksiteTask'],
    ['changeMeasure', Permission.WORKSITE_MANAGE, 'worksiteTask'],
  ] as const)('guards %s with %s', (method, permission, resource) => {
    const reflector = new Reflector();
    const handler = ContractController.prototype[method];
    expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual([permission]);
    expect(reflector.get(WORKSITE_OF_KEY, handler)?.resource).toBe(resource);
  });
});

describe('ContractController — a task’s own quantity (docs/27)', () => {
  const own: ITaskContractItem = { ...share, id: 's-own', contractItemId: 'ci-own', number: 'task:t-1', unit: 'ml', unitPrice: 0, plannedValue: 0, ownMeasure: true };
  const measure = { unit: 'ml', plannedQuantity: 120 };

  it('gives it and answers with the task’s share of it alone, no price to whoever may not see them', async () => {
    port.taskShares.mockResolvedValueOnce([own]);
    const shown = await controller().giveMeasure('org-1', foreman, 't-1', measure);
    expect(port.setOwnMeasure).toHaveBeenCalledWith('org-1', 't-1', measure, 'create');
    expect(shown).toMatchObject({ id: 's-own', ownMeasure: true, unit: 'ml' });
    expect(shown).not.toHaveProperty('unitPrice');
    port.taskShares.mockResolvedValueOnce([own]);
    await controller().changeMeasure('org-1', foreman, 't-1', { plannedQuantity: 150 });
    expect(port.setOwnMeasure).toHaveBeenLastCalledWith('org-1', 't-1', { plannedQuantity: 150 }, 'update');
  });

  it('refuses a change that changes nothing, before any write', async () => {
    await expect(controller().changeMeasure('org-1', foreman, 't-1', {})).rejects.toMatchObject({ kind: 'invalid-input' });
    expect(port.setOwnMeasure).not.toHaveBeenCalled();
  });

  it.each([
    ['mixed', PLAN_EDIT_ERRORS.taskMeasureMixed],
    ['done', PLAN_EDIT_ERRORS.taskDone],
    ['control', PLAN_EDIT_ERRORS.taskIsControl],
    ['children', PLAN_EDIT_ERRORS.taskHasChildren],
    ['completed', PLAN_EDIT_ERRORS.worksiteCompleted],
    ['measured', 'form.errors.contractItemMeasured'],
  ] as const)('says why it is refused: %s → %s, 409', async (outcome, code) => {
    port.setOwnMeasure.mockResolvedValueOnce(outcome);
    await expect(controller().giveMeasure('org-1', manager, 't-1', measure)).rejects.toMatchObject({ kind: 'conflict', fieldErrors: [{ code }] });
  });

  it('answers 404 on a task that is not there, or one with no quantity of its own to change', async () => {
    port.setOwnMeasure.mockResolvedValueOnce('unknown');
    await expect(controller().giveMeasure('org-1', manager, 'x', measure)).rejects.toBeInstanceOf(ResourceNotFoundException);
    port.setOwnMeasure.mockResolvedValueOnce('none');
    await expect(controller().changeMeasure('org-1', manager, 't-1', { unit: 'm' })).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});
