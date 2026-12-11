import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IActivityItemReceived, IActivityPage } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { ActivityFeed } from './activity-feed';

const WS = '11111111-1111-4111-8111-111111111111';
const URL = `/worksites/${WS}/activity`;
const FIRST = `${URL}?limit=20`;
const done = (id: string, label: string, actor: string | null = 'Hedi B.'): IActivityItemReceived => ({
  id,
  kind: 'task.done',
  occurredAt: '2026-12-09T20:08:00.000Z',
  actor: actor === null ? null : { id: 'u1', label: actor },
  task: { id: 't1', label },
  subjectLabel: null,
  subjectId: null,
  params: {},
});
const page = (items: IActivityItemReceived[], nextCursor: string | null = null): IActivityPage => ({ items, nextCursor, trackedSince: '2026-12-01' });

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

/** Text matched without the isolating marks around names. */
const BARE = { normalizer: (text: string) => text.replace(/[\u2068\u2069]/g, '').trim() };

const rows = () => within(screen.getByRole('list', { name: 'Activité du chantier' })).getAllByRole('listitem');

const received = (id: string, material: string, quantity: number, at: string, order: string | null = 'BC-2026-0042', actor = 'u1'): IActivityItemReceived => ({
  id,
  kind: 'delivery.received',
  occurredAt: at,
  actor: { id: actor, label: actor === 'u1' ? 'Hedi B.' : 'Sami K.' },
  task: null,
  subjectLabel: material,
  subjectId: 'd1',
  params: { quantity, unit: 't', order },
});

describe('a delivery, one block listing its materials (docs/26, #707)', () => {
  it('lines of one delivery — same author, same order, within the same second — read as one block, in the order’s order', async () => {
    // Newest first, as the API sends them: each line a millisecond after the one before.
    api.onGet(FIRST).reply(200, page([
      received('l3', 'Sable', 5, '2026-12-09T08:00:00.002Z'),
      received('l2', 'Gravier', 12, '2026-12-09T08:00:00.001Z'),
      received('l1', 'Grave 0/20', 30, '2026-12-09T08:00:00.000Z'),
      done('a1', 'Regards'),
    ]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findByText('Livraison reçue (bon BC-2026-0042) :', BARE)).toBeTruthy();
    expect(rows().filter((row) => row.parentElement?.getAttribute('aria-label') === 'Activité du chantier')).toHaveLength(2);
    const materials = within(rows()[0]!).getAllByRole('listitem').map((line) => line.textContent?.replace(/[\u2068\u2069]/g, ''));
    expect(materials).toEqual(['30 t de Grave 0/20', '12 t de Gravier', '5 t de Sable']);
    expect(screen.queryByText(/^Livraison reçue :/, BARE)).toBeNull();
  });

  it('never together: another order, another author, more than a second apart, no order at all — each stays its own line', async () => {
    api.onGet(FIRST).reply(200, page([
      received('l6', 'Sable', 5, '2026-12-09T08:00:03.000Z', null),
      received('l5', 'Sable', 5, '2026-12-09T08:00:02.500Z', null),
      received('l4', 'Gravier', 12, '2026-12-09T08:00:01.000Z'),
      received('l3', 'Gravier', 12, '2026-12-09T08:00:00.002Z', 'BC-2026-0042', 'u2'),
      received('l2', 'Grave 0/20', 30, '2026-12-09T08:00:00.001Z', 'BC-2026-0043'),
      received('l1', 'Grave 0/20', 30, '2026-12-09T08:00:00.000Z'),
    ]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findAllByText(/^Livraison reçue : /, BARE)).toHaveLength(6);
    expect(screen.queryByText(/^Livraison reçue \(bon/, BARE)).toBeNull();
  });
});

describe('the worksite’s activity feed (docs/26)', () => {
  it('words each event, says who and when on the site’s clock, and since when the feed is kept', async () => {
    api.onGet(FIRST).reply(200, page([done('a2', 'Bordures T2'), done('a1', 'Regards', null)]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findByText('« Bordures T2 » marquée faite', BARE)).toBeTruthy();
    const [first, second] = rows();
    expect(within(first!).getByText('Hedi B.')).toBeTruthy();
    // 20:08 UTC is 21:08 in Tunis, on 24 hours.
    expect(within(first!).getByText(/21:08$/)).toBeTruthy();
    // Nobody signed it: the app's own.
    expect(within(second!).getByText('Chantia')).toBeTruthy();
    expect(screen.getByText('Suivie depuis le 1 déc. 2026')).toBeTruthy();
    expect(screen.getByText('C’est tout : le fil commence là.')).toBeTruthy();
    expect(api.history.get[0]!.url).toBe(FIRST);
  });

  it('skips a kind this screen does not know — no blank row, never a raw key (docs/26)', async () => {
    const unworded = { ...done('h', 'x'), kind: 'fuel.stolen', task: null, params: { litres: 40 } } as IActivityItemReceived;
    api.onGet(FIRST).reply(200, page([done('a2', 'Bordures T2'), unworded, done('a1', 'Regards')]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findByText('« Bordures T2 » marquée faite', BARE)).toBeTruthy();
    expect(rows()).toHaveLength(2);
    expect(screen.queryByText(/kinds\.|fuel/)).toBeNull();
  });

  it('a safety report: « Accident déclaré » and nothing more — a severity slipped in is not read (docs/36 §5.3)', async () => {
    const reported = { ...done('h', 'x'), kind: 'hse.reported', task: null, params: { kind: 'accident', severity: 'serious' } } as IActivityItemReceived;
    const reportedRight = { ...reported, id: 'h2', params: { kind: 'accident' } } as IActivityItemReceived;
    api.onGet(FIRST).reply(200, page([done('a2', 'Bordures T2'), reported, reportedRight]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findAllByText('Accident déclaré', BARE)).toHaveLength(1);
    // The one off the contract is skipped whole (knownActivity), never shown half.
    expect(rows()).toHaveLength(2);
    expect(screen.queryByText(/grave|serious/i)).toBeNull();
  });

  it('says « Un compte » for an account named by nothing — never a blank', async () => {
    api.onGet(FIRST).reply(200, page([done('a2', 'Bordures T2', '  '), done('a1', 'Regards', '')]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findByText('« Bordures T2 » marquée faite', BARE)).toBeTruthy();
    for (const row of rows()) {
      expect(within(row).getByText('Un compte')).toBeTruthy();
    }
  });

  it('lets the page’s direction stand: no line guesses its own from a name', async () => {
    api.onGet(FIRST).reply(200, page([done('a1', 'طريق')]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    const line = await screen.findByText('« طريق » marquée faite', BARE);
    expect(line.getAttribute('dir')).toBeNull();
  });

  it('skips a kind it does not know, and params off the contract — never shown half', async () => {
    api.onGet(FIRST).reply(200, page([{ ...done('a3', 'Nouveau'), kind: 'worksite.renamed' }, { ...done('a2', 'Faux'), params: { reason: 'x' } }, done('a1', 'Regards')]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findByText('« Regards » marquée faite', BARE)).toBeTruthy();
    expect(rows()).toHaveLength(1);
  });

  it('goes back in time page by page, with the cursor the page before gave', async () => {
    api.onGet(`${URL}?limit=20&cursor=k1`).reply(200, page([done('a1', 'Regards')]));
    api.onGet(FIRST).reply(200, page([done('a2', 'Bordures T2')], 'k1'));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Voir plus' }));
    expect(await screen.findByText('« Regards » marquée faite', BARE)).toBeTruthy();
    expect(rows()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Voir plus' })).toBeNull();
  });

  it('« Actualiser » puts what is new first, each event once', async () => {
    api.onGet(FIRST).replyOnce(200, page([done('a1', 'Regards')]));
    api.onGet(FIRST).replyOnce(200, page([done('a2', 'Bordures T2'), done('a1', 'Regards')]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    await screen.findByText('« Regards » marquée faite', BARE);
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));
    expect(await screen.findByText('« Bordures T2 » marquée faite', BARE)).toBeTruthy();
    expect(rows().map((row) => row.textContent)).toEqual([expect.stringContaining('Bordures T2'), expect.stringContaining('Regards')]);
  });

  it('read again after « Actualiser » (an invalidation, a retry): each page from its own cursor — no event twice, none lost', async () => {
    // Before: a2 then, past k1, a1. Meanwhile a3 is new.
    api.onGet(FIRST).replyOnce(200, page([done('a2', 'Bordures T2')], 'k1'));
    api.onGet(`${URL}?limit=20&cursor=k1`).replyOnce(200, page([done('a1', 'Regards')]));
    api.onGet(FIRST).replyOnce(200, page([done('a3', 'Caniveaux'), done('a2', 'Bordures T2')], 'k1'));
    const { queryClient } = renderWithProviders(<ActivityFeed worksiteId={WS} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Voir plus' }));
    await screen.findByText('« Regards » marquée faite', BARE);
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }));
    await screen.findByText('« Caniveaux » marquée faite', BARE);
    // The whole feed read again, the way TanStack does it: from the first page, each next one by the cursor before.
    api.onGet(FIRST).replyOnce(200, page([done('a3', 'Caniveaux'), done('a2', 'Bordures T2')], 'k2'));
    api.onGet(`${URL}?limit=20&cursor=k2`).replyOnce(200, page([done('a1', 'Regards')]));
    const before = api.history.get.length;
    await queryClient.refetchQueries({ queryKey: ['activity', WS] });
    // Two pages held, two read: one page for one cursor.
    expect(api.history.get.slice(before).map((call) => call.url)).toEqual([FIRST, `${URL}?limit=20&cursor=k2`]);
    expect(queryClient.getQueryState(['activity', WS])?.status).toBe('success');
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Caniveaux'),
      expect.stringContaining('Bordures T2'),
      expect.stringContaining('Regards'),
    ]);
  });

  it('says when nothing happened yet, and when it could not be read — with a way to try again', async () => {
    api.onGet(FIRST).replyOnce(500).onGet(FIRST).reply(200, page([]));
    renderWithProviders(<ActivityFeed worksiteId={WS} />);
    expect(await screen.findByText('L’activité n’a pas pu être chargée.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Rien pour l’instant sur ce chantier.')).toBeTruthy();
  });
});
