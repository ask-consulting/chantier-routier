import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daysBefore, Permission, siteToday, type IAttendanceDay, type IAttendanceEntry } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { TeamPage } from './team-page';

let granted = new Set<Permission>();
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
}));

const WS = '11111111-1111-4111-8111-111111111111';
const TODAY = siteToday(new Date());
const [YESTERDAY, BEFORE] = daysBefore(TODAY) as [string, string];
const dayUrl = (date: string) => `/worksites/${WS}/attendance/${date}`;
const putUrl = (workerId: string) => `${dayUrl(TODAY)}/workers/${workerId}`;
const [T1, T2] = ['t1', 't2'];

const entry = (workerId: string, workerName: string, over: Partial<IAttendanceEntry> = {}): IAttendanceEntry => ({
  workerId,
  workerName,
  qualification: 'Manœuvre',
  present: null,
  hours: null,
  taskId: null,
  tasks: [
    { id: T1, label: 'Terrassement' },
    { id: T2, label: 'Bordures' },
  ],
  corrections: [],
  ...over,
});
const dayOf = (date: string, entries: IAttendanceEntry[], over: Partial<IAttendanceDay> = {}): IAttendanceDay => ({
  worksiteId: WS,
  date,
  validatedAt: null,
  validatedBy: null,
  entries,
  ...over,
});

/** The day before yesterday: Hedi on the earthworks, Sami absent, Nabil and Karim present. Yesterday: nobody — skipped. */
const SOURCE = dayOf(BEFORE, [
  entry('hedi', 'Hedi Jaziri', { present: true, taskId: T1 }),
  entry('sami', 'Sami Gharbi', { present: false }),
  entry('nabil', 'Nabil Ayari', { present: true, taskId: T2 }),
  entry('karim', 'Karim Trabelsi', { present: true, taskId: T2 }),
]);
const EMPTY = dayOf(YESTERDAY, [entry('hedi', 'Hedi Jaziri'), entry('sami', 'Sami Gharbi')]);
/** Today: Karim already tapped absent — never overwritten; the three others still to tap. */
const TODAY_DAY = dayOf(TODAY, [
  entry('hedi', 'Hedi Jaziri'),
  entry('sami', 'Sami Gharbi'),
  entry('nabil', 'Nabil Ayari', { tasks: [{ id: T1, label: 'Terrassement' }] }),
  entry('karim', 'Karim Trabelsi', { present: false }),
]);

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  granted = new Set([Permission.TIMESHEET_RECORD]);
  api.onGet(dayUrl(YESTERDAY)).reply(200, EMPTY);
  api.onGet(dayUrl(BEFORE)).reply(200, SOURCE);
});
afterEach(() => {
  api.restore();
  cleanup();
});

const sent = () =>
  api.history.put.map((call) => ({ worker: call.url?.split('/workers/')[1], body: JSON.parse(call.data as string) as Record<string, unknown> }));
const button = () => screen.findByRole('button', { name: /^Comme le / });

describe('« comme hier » on the web roll call (docs/02 §3.4, the phone’s rule)', () => {
  it('skips a day nobody worked, asks with how many and which day, then fills in only the empty rows — the task kept when still theirs', async () => {
    api.onGet(dayUrl(TODAY)).reply(200, TODAY_DAY);
    api.onPut(/\/workers\//).reply(200, TODAY_DAY);
    renderWithProviders(<TeamPage worksiteId={WS} />);

    fireEvent.click(await button());
    // Hedi and Nabil: Sami was absent, Karim is already tapped today.
    expect(screen.getByText(/^Pointer 2 présents comme le /)).toBeTruthy();
    expect(api.history.get.map((call) => call.url)).not.toContain(dayUrl(daysBefore(TODAY)[2]!));
    fireEvent.click(screen.getByRole('button', { name: 'Pointer' }));

    expect(await screen.findByText('2 présents pointés.')).toBeTruthy();
    // Nabil's task of that day is no longer his: left to the API.
    expect(sent()).toEqual([
      { worker: 'hedi', body: { present: true, taskId: T1 } },
      { worker: 'nabil', body: { present: true } },
    ]);
  });

  it('a refusal in the middle leaves the others tapped, and says how many failed', async () => {
    const three = dayOf(TODAY, [entry('hedi', 'Hedi Jaziri'), entry('nabil', 'Nabil Ayari'), entry('karim', 'Karim Trabelsi')]);
    api.onGet(dayUrl(TODAY)).reply(200, three);
    api.onPut(putUrl('hedi')).reply(200, three);
    api.onPut(putUrl('nabil')).reply(500);
    api.onPut(putUrl('karim')).reply(200, three);
    renderWithProviders(<TeamPage worksiteId={WS} />);

    fireEvent.click(await button());
    fireEvent.click(screen.getByRole('button', { name: 'Pointer' }));

    expect(await screen.findByText("1 n'a pas pu être pointé, 2 l'ont été. Pointez les restants à la main.")).toBeTruthy();
    // Each one sent, the one after the refusal too.
    expect(sent().map(({ worker }) => worker)).toEqual(['hedi', 'nabil', 'karim']);
  });

  it('sends nothing when cancelled', async () => {
    api.onGet(dayUrl(TODAY)).reply(200, TODAY_DAY);
    renderWithProviders(<TeamPage worksiteId={WS} />);
    fireEvent.click(await button());
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(await button()).toBeTruthy();
    expect(sent()).toEqual([]);
  });

  it('offers nothing on a validated day', async () => {
    api.onGet(dayUrl(TODAY)).reply(200, dayOf(TODAY, TODAY_DAY.entries, { validatedAt: '2026-12-11T17:00:00.000Z', validatedBy: 'Amel' }));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    await screen.findByText('Hedi Jaziri');
    // Let any read settle: none of the days before is asked for, so nothing can be offered.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.history.get.map((call) => call.url)).toEqual([dayUrl(TODAY)]);
    expect(screen.queryByRole('button', { name: /^Comme le / })).toBeNull();
  });

  it('offers nothing, and reads no day before, to who does not record here', async () => {
    granted = new Set();
    api.onGet(dayUrl(TODAY)).reply(200, TODAY_DAY);
    renderWithProviders(<TeamPage worksiteId={WS} />);
    await screen.findByText('Hedi Jaziri');
    await waitFor(() => expect(api.history.get.map((call) => call.url)).toEqual([dayUrl(TODAY)]));
    expect(screen.queryByRole('button', { name: /^Comme le / })).toBeNull();
  });

  it('offers nothing when everyone of that day is already tapped', async () => {
    api.onGet(dayUrl(TODAY)).reply(200, dayOf(TODAY, [entry('hedi', 'Hedi Jaziri', { present: true }), entry('nabil', 'Nabil Ayari', { present: false })]));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    await waitFor(() => expect(api.history.get.map((call) => call.url)).toContain(dayUrl(BEFORE)));
    expect(screen.queryByRole('button', { name: /^Comme le / })).toBeNull();
  });
});
