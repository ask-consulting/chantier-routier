import { ForbiddenException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { describe, expect, it, vi } from 'vitest';
import { baseGrant, externalGrant, grantAllowsEvery, Permission, UserRole, WorksiteStatus } from '@chantia/shared';
import { PERMISSIONS_KEY, WORKSITE_PARAM_KEY } from '@shared/auth/require-permissions.decorator';
import { Worksite } from '../../domain/entities/worksite.entity';
import { GetWorksitesDto } from '../dto/get-worksites.dto';
import { WorksiteController } from './worksite.controller';

/**
 * The regression this file exists for.
 *
 * `budget:read` is split from `worksite:read` so that field staff see the site
 * without its margin. The interface honoured that by hiding a column — while the
 * API kept putting `totalBudget` in the payload. Reading it took opening the
 * network tab: no exploit, no injection, just looking.
 *
 * A permission enforced only in the browser protects what a person *does*, never
 * what they *see*. These tests pin the difference.
 */

const BUDGET = 250_000;

function aWorksite(): Worksite {
  return new Worksite(
    'worksite-1',
    'org-1',
    'CH-001',
    'Rocade nord',
    null,
    null,
    null,
    null,
    null,
    null,
    WorksiteStatus.IN_PROGRESS,
    BUDGET,
  );
}

/**
 * What actually leaves the server.
 *
 * Asserting on the DTO object would be misleading: a declared class field exists
 * from `new` onwards, holding `undefined`, so the key is present in memory
 * whatever we do. `JSON.stringify` drops it — and the serialised payload is the
 * contract the client sees, so that is what these tests inspect.
 */
function onTheWire(dto: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(dto)) as Record<string, unknown>;
}

function build(worksite = aWorksite()) {
  const queryBus = {
    execute: vi.fn().mockResolvedValue({ items: [worksite], total: 1, page: 1, limit: 20 }),
  } as unknown as QueryBus;
  const commandBus = { execute: vi.fn().mockResolvedValue(worksite) } as unknown as CommandBus;

  return new WorksiteController(queryBus, commandBus);
}

/**
 * An outside party (docs/02 §3.17), at its worst: its stored profile holds
 * every permission on every worksite — the grant it is given is still cut to
 * `EXTERNAL_PERMISSIONS`, on the worksite named.
 */
const OUTSIDE = externalGrant({
  accesses: [
    { permissions: Object.values(Permission), allWorksites: true, worksiteIds: [] },
    { permissions: Object.values(Permission), allWorksites: false, worksiteIds: ['worksite-1'] },
  ],
});

describe('WorksiteController — an outside party sees no money', () => {
  it('on the list, nor by sorting on it', async () => {
    const result = await build().findAll(OUTSIDE, new GetWorksitesDto());
    expect(onTheWire(result.items[0])).not.toHaveProperty('totalBudget');
    expect(JSON.stringify(result)).not.toContain(String(BUDGET));

    const dto = new GetWorksitesDto();
    dto.sortField = 'totalBudget';
    await expect(build().findAll(OUTSIDE, dto)).rejects.toThrow();
  });

  it('on the detail, and the costs route is not theirs', async () => {
    const queryBus = { execute: vi.fn().mockResolvedValue(aWorksite()) } as unknown as QueryBus;
    const detail = await new WorksiteController(queryBus, {} as CommandBus).findOne(OUTSIDE, 'worksite-1');

    expect(onTheWire(detail)).not.toHaveProperty('totalBudget');
    // `GET /worksites/:id/costs` asks for both: the guard turns them away.
    expect(grantAllowsEvery(OUTSIDE, [Permission.WORKSITE_READ, Permission.BUDGET_READ], 'worksite-1')).toBe(false);
  });
});

describe('WorksiteController — the costs route', () => {
  it('answers only budget:read on that worksite — the counts of what is not priced included', () => {
    const asks = Reflect.getMetadata(PERMISSIONS_KEY, WorksiteController.prototype.costs) as Permission[];
    expect(asks).toEqual([Permission.WORKSITE_READ, Permission.BUDGET_READ]);
    expect(Reflect.getMetadata(WORKSITE_PARAM_KEY, WorksiteController.prototype.costs)).toBe('id');
    // A foreman reads the worksite, not its money: unratedDays and
    // unpricedAssignments never reach them, as no amount does.
    expect(grantAllowsEvery(baseGrant(UserRole.FOREMAN, 'all'), asks, 'worksite-1')).toBe(false);
    expect(grantAllowsEvery(baseGrant(UserRole.SITE_MANAGER, 'all'), asks, 'worksite-1')).toBe(true);
  });
});

describe('WorksiteController — who gets to see money', () => {
  it('omits the budget key entirely for a foreman', async () => {
    const result = await build().findAll(baseGrant(UserRole.FOREMAN, 'all'), new GetWorksitesDto());
    const [item] = result.items;

    // Not `toBeNull`: a null budget is a real, different fact — a worksite whose
    // budget was never set. The key must be **absent**, so the value never
    // reaches the client at all.
    expect(onTheWire(item)).not.toHaveProperty('totalBudget');
    expect(JSON.stringify(item)).not.toContain(String(BUDGET));
  });

  it('keeps the budget for a site manager', async () => {
    const result = await build().findAll(baseGrant(UserRole.SITE_MANAGER, 'all'), new GetWorksitesDto());

    expect(result.items[0].totalBudget).toBe(BUDGET);
  });

  it('omits it on the detail route too', async () => {
    const queryBus = { execute: vi.fn().mockResolvedValue(aWorksite()) } as unknown as QueryBus;
    const controller = new WorksiteController(queryBus, {} as CommandBus);

    const worker = await controller.findOne(baseGrant(UserRole.WORKER, 'all'), 'worksite-1');
    const admin = await controller.findOne(baseGrant(UserRole.ADMIN, 'all'), 'worksite-1');

    expect(onTheWire(worker)).not.toHaveProperty('totalBudget');
    expect(admin.totalBudget).toBe(BUDGET);
  });
});

describe('WorksiteController — sorting is a read of its own', () => {
  it('refuses to sort by budget without budget:read', async () => {
    const dto = new GetWorksitesDto();
    dto.sortField = 'totalBudget';

    // Ordering by a hidden column never prints a figure, yet hands over the
    // ranking of every budget — which for a dozen worksites is most of it.
    await expect(build().findAll(baseGrant(UserRole.FOREMAN, 'all'), dto)).rejects.toThrow(ForbiddenException);
  });

  it('allows the same sort for a site manager', async () => {
    const dto = new GetWorksitesDto();
    dto.sortField = 'totalBudget';

    await expect(build().findAll(baseGrant(UserRole.SITE_MANAGER, 'all'), dto)).resolves.toBeDefined();
  });

  it('leaves harmless sort keys alone', async () => {
    const dto = new GetWorksitesDto();
    dto.sortField = 'name';

    await expect(build().findAll(baseGrant(UserRole.FOREMAN, 'all'), dto)).resolves.toBeDefined();
  });
});

describe('WorksiteController — writes', () => {
  it('applies the same budget rule to the update response', async () => {
    const controller = build();

    const foreman = await controller.update(baseGrant(UserRole.FOREMAN, 'all'), 'worksite-1', { name: 'X' });
    const manager = await controller.update(baseGrant(UserRole.SITE_MANAGER, 'all'), 'worksite-1', { name: 'X' });

    expect(onTheWire(foreman)).not.toHaveProperty('totalBudget');
    expect(manager.totalBudget).toBe(BUDGET);
  });

  it('answers nothing on delete', async () => {
    await expect(build().remove('worksite-1')).resolves.toBeUndefined();
  });
});

describe('WorksiteController — creating a worksite', () => {
  const dto = { code: 'CH-002', name: 'Pont sud' } as never;

  it('takes managing every worksite: an access on a list of them is not enough', async () => {
    const onAList = { accesses: [{ permissions: [Permission.WORKSITE_MANAGE], allWorksites: false, worksiteIds: ['worksite-1'] }] };
    await expect(build().create('org-1', onAList, dto)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is open to whoever manages every worksite', async () => {
    await expect(build().create('org-1', baseGrant(UserRole.SITE_MANAGER, 'all'), dto)).resolves.toBeTruthy();
  });
});
