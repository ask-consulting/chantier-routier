import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, type IAccessGrant, moneyKeysIn, Permission, UserRole } from '@chantia/shared';
import { OutsidePartyMoneyException } from '../domain/cost-report.exceptions';
import {
  GetFinanceSummariesHandler,
  GetFinanceSummariesQuery,
  GetWorksiteFiguresHandler,
  GetWorksiteFiguresQuery,
  GetWorksiteFinancesHandler,
  GetWorksiteFinancesQuery,
} from './cost-figures.handlers';

const WS = 'ws-1';
const port = {
  planTree: vi.fn(async () => []),
  planTrees: vi.fn(async () => new Map()),
  received: vi.fn(async () => []),
  needed: vi.fn(async () => []),
  gaps: vi.fn(async () => ({ unvalidatedDays: 0, unassignedDays: 0, unassignedExpenses: 0 })),
};
const handler = new GetWorksiteFiguresHandler(port);

/** Only these permissions, on the worksite. */
const holding = (permissions: Permission[]): IAccessGrant => ({ accesses: [{ permissions: [Permission.WORKSITE_READ, ...permissions], allWorksites: false, worksiteIds: [WS] }] }) as unknown as IAccessGrant;

describe('the figures of a worksite', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gives the plan with worksite:read alone, and reads no material without purchase:read', async () => {
    const figures = await handler.execute(new GetWorksiteFiguresQuery(WS, holding([]), false));
    expect(Object.keys(figures).sort()).toEqual(['asOf', 'gaps', 'plan', 'worksiteId']);
    expect(port.received).not.toHaveBeenCalled();
    expect(port.needed).not.toHaveBeenCalled();
  });

  it('reads the materials with purchase:read on this worksite only — the catalogue’s right opens nothing', async () => {
    const materials = await handler.execute(new GetWorksiteFiguresQuery(WS, holding([Permission.PURCHASE_READ]), false));
    expect(Object.keys(materials).sort()).toEqual(['asOf', 'gaps', 'materials', 'plan', 'worksiteId']);
    expect(Object.keys(await handler.execute(new GetWorksiteFiguresQuery(WS, holding([Permission.MATERIAL_READ]), false)))).not.toContain('materials');
    expect(Object.keys(await handler.execute(new GetWorksiteFiguresQuery('ws-2', holding([Permission.PURCHASE_READ]), false)))).not.toContain('materials');
  });

  it('says nothing to an outside party of what the company has left to enter — not read at all', async () => {
    const figures = await handler.execute(new GetWorksiteFiguresQuery(WS, holding([Permission.PURCHASE_READ]), true));
    expect(Object.keys(figures).sort()).toEqual(['asOf', 'materials', 'plan', 'worksiteId']);
    expect(port.gaps).not.toHaveBeenCalled();
  });

  it('gives an admin both blocks, and no amount', async () => {
    const figures = await handler.execute(new GetWorksiteFiguresQuery(WS, baseGrant(UserRole.ADMIN, 'all'), false));
    expect(figures).toHaveProperty('plan');
    expect(figures).toHaveProperty('materials');
    expect(moneyKeysIn(figures)).toEqual([]);
  });
});

describe('the finances of a worksite', () => {
  it('gives no money to an outside party, whatever its profile — before reading anything', async () => {
    const finances = { inputs: vi.fn(), inputsOf: vi.fn(), worksitesInProgress: vi.fn(), taskShape: vi.fn(), saveBudget: vi.fn() };
    const money = new GetWorksiteFinancesHandler(port, finances);
    await expect(money.execute(new GetWorksiteFinancesQuery(WS, true))).rejects.toBeInstanceOf(OutsidePartyMoneyException);
    expect(finances.inputs).not.toHaveBeenCalled();
  });
});

describe('the direction view', () => {
  const money = () => ({
    inputs: vi.fn(),
    inputsOf: vi.fn(async (ids: readonly string[]) => new Map(ids.map((id) => [id, { worksiteId: id, totalBudget: 1_000, timesheets: [], expenses: [], purchases: [], openOrderLines: [], equipment: [], contractItems: [] }]))),
    worksitesInProgress: vi.fn(async (within: 'all' | readonly string[]) => (within === 'all' ? ['a', 'b'] : within).map((id) => ({ id, code: id, name: id }))),
    taskShape: vi.fn(),
    saveBudget: vi.fn(),
  });

  it('gives no money to an outside party — before reading anything', async () => {
    const finances = money();
    await expect(new GetFinanceSummariesHandler(port, finances).execute(new GetFinanceSummariesQuery(baseGrant(UserRole.ADMIN, 'all'), true))).rejects.toBeInstanceOf(OutsidePartyMoneyException);
    expect(finances.worksitesInProgress).not.toHaveBeenCalled();
  });

  it('reads every worksite listed at once — never one read per worksite — and none for one who reads budgets nowhere', async () => {
    const finances = money();
    const lines = await new GetFinanceSummariesHandler(port, finances).execute(new GetFinanceSummariesQuery(baseGrant(UserRole.ADMIN, 'all'), false));
    expect(lines.map((line) => [line.worksiteId, line.budget, line.costToDate])).toEqual([
      ['a', 1_000, 0],
      ['b', 1_000, 0],
    ]);
    expect(finances.inputsOf).toHaveBeenCalledTimes(1);
    expect(finances.inputsOf).toHaveBeenCalledWith(['a', 'b']);
    expect(port.planTrees).toHaveBeenCalledTimes(1);
    expect(await new GetFinanceSummariesHandler(port, finances).execute(new GetFinanceSummariesQuery(holding([]), false))).toEqual([]);
    expect(finances.worksitesInProgress).toHaveBeenCalledTimes(1);
  });

  it('skips a worksite gone between the list and its sources, rather than failing', async () => {
    const finances = money();
    finances.inputsOf.mockImplementation(async () => new Map([['a', { worksiteId: 'a', totalBudget: 1_000, timesheets: [], expenses: [], purchases: [], openOrderLines: [], equipment: [], contractItems: [] }]]));
    const lines = await new GetFinanceSummariesHandler(port, finances).execute(new GetFinanceSummariesQuery(baseGrant(UserRole.ADMIN, 'all'), false));
    expect(lines.map((line) => line.worksiteId)).toEqual(['a']);
  });
});
