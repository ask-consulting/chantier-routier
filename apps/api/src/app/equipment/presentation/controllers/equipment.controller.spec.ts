import { ForbiddenException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { describe, expect, it, vi } from 'vitest';
import { Reflector } from '@nestjs/core';
import { AcquisitionMethod, baseGrant, Permission, UserRole } from '@chantia/shared';
import { PERMISSIONS_KEY } from '@shared/auth/require-permissions.decorator';
import { CreateEquipmentCommand } from '../../application/commands/create-equipment.command';
import { DeleteEquipmentCommand } from '../../application/commands/delete-equipment.command';
import { UpdateEquipmentCommand } from '../../application/commands/update-equipment.command';
import { GetEquipmentListQuery } from '../../application/queries/get-equipment-list.query';
import { Equipment } from '../../domain/entities/equipment.entity';
import { GetEquipmentListDto } from '../dto/get-equipment-list.dto';
import { EquipmentController } from './equipment.controller';

/**
 * The regression this file exists for, the worksite budget's again: a foreman
 * sees the fleet, never its money — not hidden in a column, absent from the
 * payload.
 */

const PRICE = 365_000;

const machine = Equipment.create({
  id: 'eq-1',
  organizationId: 'org-1',
  typeId: 'crawler_excavator',
  designation: 'Pelle CAT 320',
  acquisitionMethod: AcquisitionMethod.CASH_PURCHASE,
  acquisitionDate: '2026-01-01',
  purchasePrice: PRICE,
  usefulLifeMonths: 60,
});

function build() {
  const queryBus = {
    execute: vi.fn(async (query: unknown) =>
      query instanceof GetEquipmentListQuery
        ? { items: [machine], total: 1, page: 1, limit: 20 }
        : machine,
    ),
  };
  const commandBus = { execute: vi.fn(async (..._args: unknown[]) => machine) };
  return {
    queryBus,
    commandBus,
    controller: new EquipmentController(
      queryBus as unknown as QueryBus,
      commandBus as unknown as CommandBus,
    ),
  };
}

function onTheWire(dto: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(dto)) as Record<string, unknown>;
}

describe('EquipmentController — who sees money', () => {
  it('omits every money field for a foreman', async () => {
    const { controller } = build();

    const [item] = (await controller.findAll(baseGrant(UserRole.FOREMAN, 'all'), new GetEquipmentListDto())).items;
    const wire = onTheWire(item);

    for (const field of [
      'purchasePrice',
      'residualValue',
      'usefulLifeMonths',
      'depreciationEndDate',
      'monthlyPayment',
      'buyoutValue',
      'dailyRate',
      'dailyCost',
      'netBookValue',
    ]) {
      expect(wire).not.toHaveProperty(field);
    }
    expect(JSON.stringify(item)).not.toContain(String(PRICE));
    expect(wire.designation).toBe('Pelle CAT 320');
  });

  it('gives a site manager the figures, computed for today', async () => {
    const { controller } = build();

    const item = await controller.findOne(baseGrant(UserRole.SITE_MANAGER, 'all'), 'eq-1');

    expect(item.purchasePrice).toBe(PRICE);
    expect(item.depreciationEndDate).toBe('2030-12-31');
    expect(typeof item.dailyCost).toBe('number');
  });
});

describe('EquipmentController — requests', () => {
  it('filters a category through the machine’s type', async () => {
    const { controller, queryBus } = build();
    const dto = Object.assign(new GetEquipmentListDto(), {
      category: 'compaction',
      sortField: 'fleetNumber',
    });

    await controller.findAll(baseGrant(UserRole.ADMIN, 'all'), dto);

    const query = queryBus.execute.mock.calls[0][0] as GetEquipmentListQuery;
    expect((query.params.filters as { type: unknown }).type).toEqual({ categoryId: 'compaction' });
    expect(query.params.sort).toEqual({ field: 'fleetNumber', order: 'asc' });
  });

  it('sends no category filter when none is asked', async () => {
    const { controller, queryBus } = build();

    await controller.findAll(baseGrant(UserRole.ADMIN, 'all'), new GetEquipmentListDto());

    const query = queryBus.execute.mock.calls[0][0] as GetEquipmentListQuery;
    expect((query.params.filters as { type?: unknown }).type).toBeUndefined();
  });

  it('creates, updates and deletes through the right commands', async () => {
    const { controller, commandBus } = build();

    await controller.create('org-1', baseGrant(UserRole.ADMIN, 'all'), {
      typeId: 'bulldozer',
      designation: 'Bull D6',
      acquisitionMethod: AcquisitionMethod.CASH_PURCHASE,
      acquisitionDate: '2026-01-01',
      purchasePrice: 1,
      usefulLifeMonths: 60,
    });
    await controller.update(baseGrant(UserRole.ADMIN, 'all'), 'eq-1', { designation: 'Bull D6T' });
    await expect(controller.remove('eq-1')).resolves.toBeUndefined();

    const [create, update, remove] = commandBus.execute.mock.calls.map((call) => call[0]);
    expect(create).toBeInstanceOf(CreateEquipmentCommand);
    expect((create as CreateEquipmentCommand).organizationId).toBe('org-1');
    expect(update).toBeInstanceOf(UpdateEquipmentCommand);
    expect(remove).toBeInstanceOf(DeleteEquipmentCommand);
  });

  it('gives a machine’s money only with budget:read on every worksite', async () => {
    const { controller } = build();

    const onOne = await controller.findOne(baseGrant(UserRole.SITE_MANAGER, ['ws-1']), 'eq-1');
    const wire = JSON.parse(JSON.stringify(onOne)) as Record<string, unknown>;
    for (const money of ['purchasePrice', 'dailyRate', 'dailyCost', 'netBookValue', 'monthlyPayment']) {
      expect(wire).not.toHaveProperty(money);
    }
    const [listed] = (await controller.findAll(baseGrant(UserRole.SITE_MANAGER, ['ws-1']), new GetEquipmentListDto()))
      .items;
    expect(JSON.parse(JSON.stringify(listed))).not.toHaveProperty('dailyCost');

    const admin = await controller.findOne(baseGrant(UserRole.ADMIN, 'all'), 'eq-1');
    expect(admin.dailyCost).toBeDefined();
  });

  it('lets only budget:manage on every worksite write a machine’s prices', async () => {
    const { controller, commandBus } = build();
    const onOne = baseGrant(UserRole.SITE_MANAGER, ['ws-1']);

    await expect(controller.update(onOne, 'eq-1', { purchasePrice: 1 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.create('org-1', onOne, {
        typeId: 'excavator',
        designation: 'Pelle',
        acquisitionMethod: AcquisitionMethod.CASH_PURCHASE,
        acquisitionDate: '2026-01-15',
        purchasePrice: 1,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(commandBus.execute).not.toHaveBeenCalled();

    // The way it was acquired clears the prices that no longer fit: money too.
    await expect(
      controller.update(onOne, 'eq-1', { acquisitionMethod: AcquisitionMethod.SHORT_TERM_RENTAL }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // A change with no money in it is not a price.
    await controller.update(onOne, 'eq-1', { designation: 'Pelle CAT' });
    expect(commandBus.execute).toHaveBeenCalledTimes(1);
  });

  it('records a machine without its money — bought outright, its price to set', async () => {
    const { controller, commandBus } = build();
    const onOne = baseGrant(UserRole.SITE_MANAGER, ['ws-1']);

    await controller.create('org-1', onOne, { typeId: 'excavator', designation: 'Pelle', acquisitionDate: '2026-01-15' });

    const [command] = commandBus.execute.mock.calls.at(-1) as [CreateEquipmentCommand];
    expect(command.data).toMatchObject({ acquisitionMethod: AcquisitionMethod.CASH_PURCHASE });
    expect(command.data).not.toHaveProperty('purchasePrice');
  });

  it('asks equipment:manage alone to add or change a machine: the money is checked field by field', () => {
    const reflector = new Reflector();
    const proto = EquipmentController.prototype;
    for (const route of [proto.create, proto.update]) {
      expect(reflector.get(PERMISSIONS_KEY, route)).toEqual([Permission.EQUIPMENT_MANAGE]);
    }
  });
});
