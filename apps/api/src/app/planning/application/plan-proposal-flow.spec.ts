import { describe, expect, it, vi } from 'vitest';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { PlanProposalPort } from '../domain/ports/plan-proposal.port';
import { GetPlanProposalHandler, GetPlanProposalQuery } from './plan-proposal.handlers';

describe('the planning proposed, its query', () => {
  const port = { findItems: vi.fn() };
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
