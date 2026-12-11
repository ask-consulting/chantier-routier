import { cleanup, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { siteToday, type IAttendanceEntry } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { TeamPage } from './team-page';

vi.mock('@/features/auth', () => ({ usePermission: () => false }));

const WS = '11111111-1111-4111-8111-111111111111';
const TODAY = siteToday(new Date());
const NAME = 'Béchir Ben Salah Trabelsi';
const entry: IAttendanceEntry = {
  workerId: 'b',
  workerName: NAME,
  qualification: 'Chef d’équipe',
  present: null,
  hours: null,
  taskId: null,
  tasks: [],
  corrections: [],
};

afterEach(cleanup);

/*
 * At 375 px the row holds the badge, two links and the name (#613, tester).
 * The layout is CSS: what is checked is the classes that make it hold, each
 * seen to fail on its own in a 375 px Chromium render.
 */
describe('a roll-call row on a phone', () => {
  it('keeps the name on one line, cut before the badge, and gives it the avatar’s room', async () => {
    const api = new MockAdapter(apiClient);
    api.onGet(`/worksites/${WS}/attendance/${TODAY}`).reply(200, { worksiteId: WS, date: TODAY, validatedAt: null, validatedBy: null, entries: [entry] });
    renderWithProviders(<TeamPage worksiteId={WS} />);

    const name = await screen.findByText(NAME);
    expect(name.className.split(' ')).toContain('truncate');
    // The whole name stays readable on hover.
    expect(name.getAttribute('title')).toBe(NAME);
    // `hidden` would lose to the avatar's own `inline-grid`, later in the sheet: a variant wins.
    const avatar = name.closest('button')!.querySelector('[aria-hidden="true"]')!;
    expect(avatar.className.split(' ')).toContain('max-sm:hidden');
    expect(avatar.className.split(' ')).not.toContain('hidden');
    // The badge goes under the name below `sm`: the name and the qualification get the row's width (tester, #616).
    const row = name.closest('button')!.className.split(' ');
    expect(row).toContain('max-sm:flex-col');
    expect(name.parentElement!.className.split(' ')).toContain('max-sm:w-full');
    api.restore();
  });

  it('cuts a name, and a qualification, at their own end — a Latin name in Arabic keeps its first name', async () => {
    const api = new MockAdapter(apiClient);
    api.onGet(`/worksites/${WS}/attendance/${TODAY}`).reply(200, { worksiteId: WS, date: TODAY, validatedAt: null, validatedBy: null, entries: [entry] });
    renderWithProviders(<TeamPage worksiteId={WS} />);
    expect((await screen.findByText(NAME)).getAttribute('dir')).toBe('auto');
    expect(screen.getByText('Chef d’équipe').getAttribute('dir')).toBe('auto');
    api.restore();
  });
});
