import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { Organization } from '../domain/entities/organization.entity';
import {
  GetAssistantHistoryHandler,
  GetAssistantHistoryQuery,
  GetOrganizationHandler,
  GetOrganizationQuery,
  SetAssistantCommand,
  SetAssistantHandler,
  UpdateOrganizationCommand,
  UpdateOrganizationHandler,
} from './organization.handlers';

/**
 * Paramètres › Entreprise.
 *
 *   1. **One's own company only**: its id comes from the token.
 *   2. **The currency never changes** — every amount already stored means something in it.
 *   3. **The consent to the AI assistant is a history**: who agreed, who withdrew, and when.
 */

const MINE = new Organization('org-a', 'ELLOUZE construction', 'TND');
const organizations = { findById: vi.fn(), save: vi.fn(async (organization: Organization) => organization) };
const consents = { latest: vi.fn(), history: vi.fn(), add: vi.fn() };
const users = { findById: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  organizations.findById.mockImplementation(async (id: string) => (id === 'org-a' ? MINE : null));
  organizations.save.mockImplementation(async (organization: Organization) => organization);
  consents.latest.mockResolvedValue(null);
});

describe('the company', () => {
  const get = new GetOrganizationHandler(organizations as never, consents);
  const update = new UpdateOrganizationHandler(organizations as never, consents);

  it('shows its facts, and an assistant never turned on', async () => {
    await expect(get.execute(new GetOrganizationQuery('org-a'))).resolves.toEqual({
      id: 'org-a',
      name: 'ELLOUZE construction',
      currency: 'TND',
      legalName: null,
      taxId: null,
      address: null,
      phone: null,
      email: null,
      assistant: { enabled: false, since: null, by: null },
    });
    await expect(get.execute(new GetOrganizationQuery('org-z'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('changes its facts — a blank clears one, an absent one stays — never its currency', async () => {
    const before = MINE.withDetails({ phone: '+216 74 000 000', address: 'Sfax' });
    organizations.findById.mockResolvedValue(before);

    const after = await update.execute(
      new UpdateOrganizationCommand('org-a', {
        legalName: '  ELLOUZE Construction SARL ',
        taxId: ' 1234567 a/m/000 ',
        address: '',
        currency: 'EUR',
      } as never),
    );

    expect(after).toMatchObject({
      name: 'ELLOUZE construction',
      currency: 'TND',
      legalName: 'ELLOUZE Construction SARL',
      taxId: '1234567A/M/000',
      address: null,
      phone: '+216 74 000 000',
    });
    expect(organizations.save.mock.calls[0]?.[0].id).toBe('org-a');
  });
});

describe('the assistant', () => {
  const set = new SetAssistantHandler(organizations as never, consents, users as never);

  it('records who turned it on, and when', async () => {
    users.findById.mockResolvedValue({ firstName: 'Abdellatif', lastName: 'E.' });
    consents.latest
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ enabled: true, at: '2026-12-05T09:00:00.000Z', by: 'Abdellatif E.' });

    const view = await set.execute(new SetAssistantCommand('org-a', 'u1', true));

    expect(consents.add).toHaveBeenCalledWith({ organizationId: 'org-a', enabled: true, byId: 'u1', byName: 'Abdellatif E.' });
    // The company is named in every read of the consent.
    expect(consents.latest).toHaveBeenCalledWith('org-a');
    expect(view.assistant).toEqual({ enabled: true, since: '2026-12-05T09:00:00.000Z', by: 'Abdellatif E.' });
  });

  it('adds nothing when the state does not change: the history says who decided, not who clicked twice', async () => {
    consents.latest.mockResolvedValue({ enabled: true, at: '2026-12-05T09:00:00.000Z', by: 'A' });
    await set.execute(new SetAssistantCommand('org-a', 'u1', true));
    consents.latest.mockResolvedValue(null);
    await set.execute(new SetAssistantCommand('org-a', 'u1', false));
    expect(consents.add).not.toHaveBeenCalled();
  });

  it('records a withdrawal, keeping who had agreed before, and says when it went off', async () => {
    users.findById.mockResolvedValue(null);
    consents.latest
      .mockResolvedValueOnce({ enabled: true, at: '2026-12-05T09:00:00.000Z', by: 'A' })
      .mockResolvedValue({ enabled: false, at: '2026-12-06T09:00:00.000Z', by: 'u2' });

    const view = await set.execute(new SetAssistantCommand('org-a', 'u2', false));

    expect(consents.add).toHaveBeenCalledWith({ organizationId: 'org-a', enabled: false, byId: 'u2', byName: 'u2' });
    expect(view.assistant).toEqual({ enabled: false, since: '2026-12-06T09:00:00.000Z', by: 'u2' });
  });

  it('lists the history, newest first', async () => {
    consents.history.mockResolvedValue([{ enabled: false, at: 'b', by: 'B' }, { enabled: true, at: 'a', by: 'A' }]);
    await expect(new GetAssistantHistoryHandler(consents).execute(new GetAssistantHistoryQuery('org-a'))).resolves.toHaveLength(2);
    expect(consents.history).toHaveBeenCalledWith('org-a');
  });
});
