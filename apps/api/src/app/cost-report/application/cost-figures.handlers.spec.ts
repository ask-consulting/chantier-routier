import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, type IAccessGrant, moneyKeysIn, Permission, UserRole } from '@chantia/shared';
import { OutsidePartyMoneyException } from '../domain/cost-report.exceptions';
import { GetWorksiteFiguresHandler, GetWorksiteFiguresQuery, GetWorksiteFinancesHandler, GetWorksiteFinancesQuery } from './cost-figures.handlers';

const WS = 'ws-1';
const port = {
  planTree: vi.fn(async () => []),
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
    const figures = await handler.execute(new GetWorksiteFiguresQuery(WS, holding([])));
    expect(Object.keys(figures).sort()).toEqual(['asOf', 'gaps', 'plan', 'worksiteId']);
    expect(port.received).not.toHaveBeenCalled();
    expect(port.needed).not.toHaveBeenCalled();
  });

  it('reads the materials with purchase:read on this worksite only — the catalogue’s right opens nothing', async () => {
    const materials = await handler.execute(new GetWorksiteFiguresQuery(WS, holding([Permission.PURCHASE_READ])));
    expect(Object.keys(materials).sort()).toEqual(['asOf', 'gaps', 'materials', 'plan', 'worksiteId']);
    expect(Object.keys(await handler.execute(new GetWorksiteFiguresQuery(WS, holding([Permission.MATERIAL_READ]))))).not.toContain('materials');
    expect(Object.keys(await handler.execute(new GetWorksiteFiguresQuery('ws-2', holding([Permission.PURCHASE_READ]))))).not.toContain('materials');
  });

  it('gives an admin both blocks, and no amount', async () => {
    const figures = await handler.execute(new GetWorksiteFiguresQuery(WS, baseGrant(UserRole.ADMIN, 'all')));
    expect(figures).toHaveProperty('plan');
    expect(figures).toHaveProperty('materials');
    expect(moneyKeysIn(figures)).toEqual([]);
  });
});

describe('the finances of a worksite', () => {
  it('gives no money to an outside party, whatever its profile — before reading anything', async () => {
    const finances = { inputs: vi.fn(), worksiteOfTask: vi.fn(), saveBudget: vi.fn() };
    const money = new GetWorksiteFinancesHandler(port, finances);
    await expect(money.execute(new GetWorksiteFinancesQuery(WS, true))).rejects.toBeInstanceOf(OutsidePartyMoneyException);
    expect(finances.inputs).not.toHaveBeenCalled();
  });
});
