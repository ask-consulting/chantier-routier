import { ForbiddenException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { describe, expect, it, vi } from 'vitest';
import { Reflector } from '@nestjs/core';
import { baseGrant, PayMode, Permission, UserRole } from '@chantia/shared';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import {
  AssignTaskWorkerCommand,
  AttachWorksiteWorkerCommand,
  ChangeTaskWorkerRateCommand,
  ChangeWorksiteWorkerRateCommand,
  DetachWorksiteWorkerCommand,
  GetTaskTeamQuery,
  LinkTaskEquipmentCommand,
  RemoveTaskWorkerCommand,
  UnlinkTaskEquipmentCommand,
} from '../../application/task-team.messages';
import { TaskTeamController } from './task-team.controller';

describe('the task team routes', () => {
  const query = vi.fn();
  const command = vi.fn();
  const controller = new TaskTeamController(
    { execute: query } as unknown as QueryBus,
    { execute: command } as unknown as CommandBus,
  );

  it('withholds rates from a role that does not read budgets', async () => {
    await controller.find(baseGrant(UserRole.SITE_MANAGER, 'all'), false, 'ws');
    await controller.find(baseGrant(UserRole.FOREMAN, 'all'), false, 'ws');

    expect(query.mock.calls.map((call) => call[0])).toEqual([
      new GetTaskTeamQuery('ws', true),
      new GetTaskTeamQuery('ws', false),
    ]);
  });

  it('passes each change down', async () => {
    const data = { workerId: 'w', payMode: PayMode.HOUR };
    const grant = baseGrant(UserRole.SITE_MANAGER, 'all');
    await controller.assignWorker('org', 't', data, grant);
    await controller.removeWorker('a');
    await controller.linkEquipment('org', 't', { equipmentAssignmentId: 'b' });
    await controller.unlinkEquipment('l');
    await controller.attachWorker('org', 'ws', { workerId: 'g', payMode: PayMode.DAY }, grant);
    await controller.detachWorker('c');
    await controller.changeTaskWorkerRate('a', { rate: 56000 }, 'u');
    await controller.changeWorksiteWorkerRate('c', { rate: 60000 });

    expect(command.mock.calls.map((call) => call[0])).toEqual([
      new AssignTaskWorkerCommand('org', 't', data, grant, null),
      new RemoveTaskWorkerCommand('a'),
      new LinkTaskEquipmentCommand('org', 't', 'b'),
      new UnlinkTaskEquipmentCommand('l'),
      new AttachWorksiteWorkerCommand('org', 'ws', { workerId: 'g', payMode: PayMode.DAY }, grant, null),
      new DetachWorksiteWorkerCommand('c'),
      new ChangeTaskWorkerRateCommand('a', { rate: 56000 }, 'u'),
      new ChangeWorksiteWorkerRateCommand('c', { rate: 60000 }, null),
    ]);
  });

  it('asks budget:read on the worksite to change a rate, as money', () => {
    const reflector = new Reflector();
    const proto = TaskTeamController.prototype;
    for (const route of [proto.changeTaskWorkerRate, proto.changeWorksiteWorkerRate]) {
      expect(reflector.get(PERMISSIONS_KEY, route)).toEqual([Permission.WORKSITE_MANAGE, Permission.BUDGET_READ]);
    }
    expect(reflector.get(WORKSITE_OF_KEY, proto.changeTaskWorkerRate)).toMatchObject({ resource: 'taskWorker' });
    expect(reflector.get(WORKSITE_OF_KEY, proto.changeWorksiteWorkerRate)).toMatchObject({ resource: 'worksiteWorker' });
  });

  it('shows an outside party no team: the company’s workers are not theirs to see', async () => {
    query.mockClear();
    const outside = { accesses: [{ permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['ws'] }] };

    await expect(controller.find(outside, true, 'ws')).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });
});
