import { QueryBus } from '@nestjs/cqrs';
import { describe, expect, it, vi } from 'vitest';
import { PLAN_EDIT_ERRORS, PLAN_PROPOSAL_ERRORS } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { contractVersionOf } from '../domain/plan-proposal';
import type { PlanProposalPort } from '../domain/ports/plan-proposal.port';
import { CreatePlanFromProposalCommand, CreatePlanFromProposalHandler, GetPlanProposalHandler, GetPlanProposalQuery } from './plan-proposal.handlers';
import { GetWorksitePlanQuery } from './worksite-plan.messages';

describe('the planning proposed, its query', () => {
  const port = { findItems: vi.fn(), createFromProposal: vi.fn() };
  const handler = new GetPlanProposalHandler(port as unknown as PlanProposalPort);

  it('proposes from the worksite’s items, and answers 404 an unknown worksite', async () => {
    port.findItems.mockResolvedValueOnce([{ id: 'i', number: '1', label: 'Bordures T2', unit: 'ml', quantity: 5, position: 1 }]);
    const proposal = await handler.execute(new GetPlanProposalQuery('ws'));
    expect(port.findItems).toHaveBeenCalledWith('ws');
    expect(proposal.phases.map((phase) => phase.label)).toEqual(['Trottoirs']);

    port.findItems.mockResolvedValueOnce(null);
    await expect(handler.execute(new GetPlanProposalQuery('ws'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

describe('the planning proposed, created', () => {
  const port = { findItems: vi.fn(), createFromProposal: vi.fn() };
  const queryBus = { execute: vi.fn(async () => ({ tasks: [] })) };
  const handler = new CreatePlanFromProposalHandler(port as unknown as PlanProposalPort, queryBus as unknown as QueryBus);
  const items = [{ id: '00000000-0000-4000-8000-000000000001', number: '1', label: 'Bordures', unit: 'ml', quantity: 5, position: 1, section: null }];
  const version = contractVersionOf(items);
  const sent = (contractVersion = version, label = 'Trottoirs') =>
    new CreatePlanFromProposalCommand('ws', { contractVersion, phases: [{ key: 'family:sidewalks', label, tasks: [{ key: items[0]!.id, contractItemId: items[0]!.id, label: 'Bordures' }] }] });
  const codesOf = async (promise: Promise<unknown>) => {
    const error = (await promise.catch((caught: unknown) => caught)) as { kind: string; fieldErrors: { code: string; params?: object }[] };
    return [error.kind, error.fieldErrors.map(({ code, params }) => ({ code, ...(params ? { params } : {}) }))];
  };

  it('creates on the schedule it was computed on, then answers the planning as read', async () => {
    port.findItems.mockResolvedValue(items);
    port.createFromProposal.mockResolvedValueOnce('created');
    expect(await handler.execute(sent())).toEqual({ tasks: [] });
    expect(port.createFromProposal).toHaveBeenCalledWith('ws', version, { phases: [{ label: 'Trottoirs', tasks: [{ contractItemId: items[0]!.id, label: 'Bordures' }] }] });
    expect(queryBus.execute).toHaveBeenCalledWith(new GetWorksitePlanQuery('ws', false));
  });

  it('refuses before writing: an unknown worksite, another schedule, a line at fault by its key', async () => {
    port.createFromProposal.mockClear();
    port.findItems.mockResolvedValueOnce(null);
    await expect(handler.execute(sent())).rejects.toBeInstanceOf(ResourceNotFoundException);
    port.findItems.mockResolvedValue(items);
    expect(await codesOf(handler.execute(sent('old')))).toEqual(['conflict', [{ code: PLAN_PROPOSAL_ERRORS.contractChanged }]]);
    expect(await codesOf(handler.execute(sent(version, ' ')))).toEqual(['invalid-input', [{ code: PLAN_PROPOSAL_ERRORS.labelInvalid, params: { key: 'family:sidewalks' } }]]);
    expect(port.createFromProposal).not.toHaveBeenCalled();
  });

  it('says what the lock found', async () => {
    port.findItems.mockResolvedValue(items);
    port.createFromProposal.mockResolvedValueOnce('unknown');
    await expect(handler.execute(sent())).rejects.toBeInstanceOf(ResourceNotFoundException);
    for (const [outcome, code] of [['completed', PLAN_EDIT_ERRORS.worksiteCompleted], ['planExists', PLAN_PROPOSAL_ERRORS.planExists], ['contractChanged', PLAN_PROPOSAL_ERRORS.contractChanged]] as const) {
      port.createFromProposal.mockResolvedValueOnce(outcome);
      expect(await codesOf(handler.execute(sent()))).toEqual(['conflict', [{ code }]]);
    }
  });
});
