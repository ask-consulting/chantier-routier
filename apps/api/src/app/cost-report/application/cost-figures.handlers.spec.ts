import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, type IAccessGrant, moneyKeysIn, Permission, UserRole } from '@chantia/shared';
import { GetWorksiteFiguresHandler, GetWorksiteFiguresQuery } from './cost-figures.handlers';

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

  it('reads no block without its right: what is not read cannot be shown', async () => {
    const figures = await handler.execute(new GetWorksiteFiguresQuery(WS, holding([])));
    expect(Object.keys(figures).sort()).toEqual(['asOf', 'gaps', 'worksiteId']);
    expect(port.planTree).not.toHaveBeenCalled();
    expect(port.received).not.toHaveBeenCalled();
    expect(port.needed).not.toHaveBeenCalled();
  });

  it('reads each block with its own right, on this worksite only', async () => {
    expect(Object.keys(await handler.execute(new GetWorksiteFiguresQuery(WS, holding([Permission.PLAN_READ]))))).toContain('plan');
    const materials = await handler.execute(new GetWorksiteFiguresQuery(WS, holding([Permission.MATERIAL_READ])));
    expect(Object.keys(materials).sort()).toEqual(['asOf', 'gaps', 'materials', 'worksiteId']);
    // The right on another worksite opens nothing here.
    expect(Object.keys(await handler.execute(new GetWorksiteFiguresQuery('ws-2', holding([Permission.PLAN_READ]))))).not.toContain('plan');
  });

  it('gives an admin both blocks, and no amount', async () => {
    const figures = await handler.execute(new GetWorksiteFiguresQuery(WS, baseGrant(UserRole.ADMIN, 'all')));
    expect(figures).toHaveProperty('plan');
    expect(figures).toHaveProperty('materials');
    expect(moneyKeysIn(figures)).toEqual([]);
  });
});
