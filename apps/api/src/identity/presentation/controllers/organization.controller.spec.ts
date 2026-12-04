import { describe, expect, it, vi } from 'vitest';
import {
  GetAssistantHistoryQuery,
  GetOrganizationQuery,
  SetAssistantCommand,
  UpdateOrganizationCommand,
} from '../../application/organization.handlers';
import { OrganizationController } from './organization.controller';

describe('OrganizationController', () => {
  it('only ever names the caller’s company, from the token', async () => {
    const queryBus = { execute: vi.fn() };
    const commandBus = { execute: vi.fn() };
    const controller = new OrganizationController(queryBus as never, commandBus as never);

    await controller.find('org-a');
    await controller.update('org-a', { name: 'X' });
    await controller.setAssistant('org-a', 'u1', { enabled: true });
    await controller.history('org-a');

    expect(queryBus.execute.mock.calls[0]?.[0]).toEqual(new GetOrganizationQuery('org-a'));
    expect(commandBus.execute.mock.calls.map((call) => call[0])).toEqual([
      new UpdateOrganizationCommand('org-a', { name: 'X' }),
      new SetAssistantCommand('org-a', 'u1', true),
    ]);
    expect(queryBus.execute.mock.calls[1]?.[0]).toEqual(new GetAssistantHistoryQuery('org-a'));
  });
});

