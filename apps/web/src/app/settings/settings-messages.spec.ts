import { describe, expect, it, vi } from 'vitest';
import ar from '../../../messages/ar.json';
import fr from '../../../messages/fr.json';

// Every tile counted, its switch open or not: a tile switched on later must not show a raw key (#616, tester).
vi.mock('@/features/reimbursements', async (original) => ({ ...(await original<typeof import('@/features/reimbursements')>()), REIMBURSEMENTS_READY: true }));
import { SETTINGS } from './settings-shell';

describe('the tiles of Paramètres', () => {
  const keys = SETTINGS.flatMap((group) => group.entries.map((entry) => entry.key));

  it('counts the reimbursements tile', () => {
    expect(keys).toContain('reimbursements');
  });

  it.each([
    ['fr', fr],
    ['ar', ar],
  ] as const)('has a name and a hint for every tile in %s', (_, messages) => {
    const nav = messages.settingsNav as { entry: Record<string, string>; hint: Record<string, string> };
    const missing = keys.flatMap((key) => [...(nav.entry[key] ? [] : [`entry.${key}`]), ...(nav.hint[key] ? [] : [`hint.${key}`])]);
    expect(missing).toEqual([]);
  });
});
