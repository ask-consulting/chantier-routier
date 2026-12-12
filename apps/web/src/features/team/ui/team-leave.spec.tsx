import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AbsenceKind, AbsencePart, ATTENDANCE_AUTO_REASONS, Permission, siteToday, type IAttendanceCorrection, type IAttendanceDay, type IAttendanceEntry, type IDayAbsence } from '@chantia/shared';
import arabic from '../../../../messages/ar.json';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { TeamPage } from './team-page';

/**
 * A leave set at the office is what the day is paid on: the roll call says
 * it, and takes it off only for whoever answered so — while the reasons are
 * not offered (`ATTENDANCE_ABSENCE_READY` closed, as in the app) and once
 * they are.
 */
const mock = vi.hoisted(() => ({ ready: false, granted: new Set<string>() }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: Permission) => mock.granted.has(permission) }));
vi.mock('../model/absence', async (original) => ({
  ...(await original<typeof import('../model/absence')>()),
  get ATTENDANCE_ABSENCE_READY() {
    return mock.ready;
  },
}));

const WS = '11111111-1111-4111-8111-111111111111';
const DAY_URL = `/worksites/${WS}/attendance/${siteToday(new Date())}`;
const READ = '2026-12-11T08:00:00.000Z';
const LEAVE: IDayAbsence = { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL };
const WORDS = {
  fr: { row: /Karim Ben Salah/, word: 'congé', ask: 'Un congé est posé ce jour-là : le retirer ?', keep: 'Garder le congé', remove: 'Retirer le congé', after: 'Une fois retiré, le bureau devra le reposer.', corrected: 'Un congé est posé ce jour-là : cette correction le retire.' },
  ar: { row: /Karim Ben Salah/, word: 'كونجي', ask: 'فما كونجي في النهار هذا: تنحّيه؟', keep: 'خلّي الكونجي', remove: 'نحّي الكونجي', after: 'كان تنحّيه، البيرو لازم يعاود يحطّو.', corrected: 'فما كونجي في النهار هذا: التصليح هذا ينحّيه.' },
};

const entry = (over: Partial<IAttendanceEntry>): IAttendanceEntry => ({
  workerId: 'karim',
  workerName: 'Karim Ben Salah',
  qualification: 'Chef',
  present: false,
  hours: 0,
  absence: LEAVE,
  updatedAt: READ,
  taskId: null,
  tasks: [],
  corrections: [],
  ...over,
});

let api: MockAdapter;
const open = async (one: IAttendanceEntry, locale: 'fr' | 'ar' = 'fr', over: Partial<IAttendanceDay> = {}) => {
  const day = { worksiteId: WS, date: siteToday(new Date()), validatedAt: null, validatedBy: null, entries: [one], ...over };
  api.onGet(DAY_URL).reply(200, day);
  api.onPut(`${DAY_URL}/workers/karim`).reply(200, { ...day, entries: [{ ...one, present: true, absence: null }] });
  const page = <TeamPage worksiteId={WS} />;
  renderWithProviders(
    locale === 'fr' ? page : (
      <NextIntlClientProvider locale="ar" messages={arabic}>
        {page}
      </NextIntlClientProvider>
    ),
  );
  return screen.findByRole('button', { name: WORDS[locale].row });
};
const sent = () => api.history.put.map((call) => JSON.parse(call.data as string) as Record<string, unknown>);
const question = () => document.querySelector<HTMLElement>('dialog[open]');

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  api = new MockAdapter(apiClient);
  mock.ready = false;
  mock.granted = new Set([Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe.each(['fr', 'ar'] as const)('a worker on leave (%s)', (locale) => {
  const said = WORDS[locale];

  it('is said to be, and a tap asks first: kept, nothing is sent; taken off, it goes with the version read', async () => {
    const row = await open(entry({}), locale);
    expect(within(row).getByText(`Chef · ${said.word}`)).toBeTruthy();
    fireEvent.click(row);
    expect(within(question()!).getByText(said.ask)).toBeTruthy();
    expect(within(question()!).getByText(/Karim Ben Salah/)).toBeTruthy();
    expect(within(question()!).getByText(said.after)).toBeTruthy();
    fireEvent.click(within(question()!).getByText(said.keep));
    await waitFor(() => expect(question()).toBeNull());
    expect(sent()).toEqual([]);
    expect(within(row).getByText(`Chef · ${said.word}`)).toBeTruthy();

    // Presses are dropped for a moment after a panel closes: this one comes from the keyboard.
    fireEvent.click(row, { detail: 0 });
    fireEvent.click(within(question()!).getByText(said.remove), { detail: 0 });
    await waitFor(() => expect(sent()).toEqual([{ present: true, expectedUpdatedAt: READ }]));
    await waitFor(() => expect(question()).toBeNull());
  });

  it('on a validated day, the correction says the leave goes — its reason is the question', async () => {
    mock.granted.add(Permission.TIMESHEET_CORRECT);
    const row = await open(entry({}), locale, { validatedAt: READ, validatedBy: 'Amel' });
    fireEvent.click(row);
    expect(within(question()!).getByText(said.corrected)).toBeTruthy();
    expect(within(question()!).queryByText(said.ask)).toBeNull();
    // Before, then after, the way the sentence is read.
    expect(question()!.textContent).toContain(locale === 'ar' ? ' ← ' : ' → ');
  });
});

describe('a correction of a leave, under the row', () => {
  const trace = (over: Partial<IAttendanceCorrection>): IAttendanceCorrection => ({
    id: 'c',
    correctedById: 'u',
    correctedBy: 'Amel',
    correctedAt: READ,
    reason: 'Oublié',
    before: { present: false, hours: 0, taskId: null, absence: LEAVE },
    after: { present: false, hours: 0, taskId: null, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF } },
    ...over,
  });
  const read = async (correction: IAttendanceCorrection) => {
    await open(entry({ corrections: [correction] }));
    return screen.getByRole('list', { name: /Corrections/ }).textContent;
  };

  it('says the leave before and after', async () => {
    expect(await read(trace({}))).toContain('Absent · Congé payé · Journée → Absent · Congé sans solde · Demi-journée — « Oublié »');
  });

  it.each([
    [ATTENDANCE_AUTO_REASONS.presentOnAbsence, 'Marqué présent : la journée d’absence a été retirée.'],
    ['attendance.reasons.somethingNew', 'Noté par l’application, sans motif écrit.'],
  ])('%s, written by nobody: said in words, never as a code', async (reason, said) => {
    const text = await read(trace({ reason }));
    expect(text).toContain(`— ${said}`);
    expect(text).not.toContain('attendance.reasons');
  });

  it('in the question of a correction too: the leave kept before, gone after', async () => {
    mock.granted.add(Permission.TIMESHEET_CORRECT);
    fireEvent.click(await open(entry({}), 'fr', { validatedAt: READ, validatedBy: 'Amel' }));
    expect(question()!.textContent).toContain('Absent · Congé payé · Journée → Au chantier (sans tâche)');
    expect(question()!.textContent).not.toContain('(sans tâche) · Congé');
  });
});

describe('a leave, and what is not one', () => {
  it.each([
    ['the leave taken off', { entries: [entry({ absence: null })] }],
    ['the day validated', { validatedAt: READ, validatedBy: 'Amel' }],
  ])('the question open, %s meanwhile: no longer asked, nor by itself later', async (_case, change) => {
    fireEvent.click(await open(entry({})));
    expect(question()).toBeTruthy();
    const day = { worksiteId: WS, date: siteToday(new Date()), validatedAt: null, validatedBy: null, entries: [entry({})] };
    const again = async (body: object) => {
      const before = api.history.get.filter((call) => call.url === DAY_URL).length;
      api.onGet(DAY_URL).reply(200, body);
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await waitFor(() => expect(api.history.get.filter((call) => call.url === DAY_URL).length).toBeGreaterThan(before));
      await new Promise((done) => setTimeout(done, 20));
    };
    await again({ ...day, ...change });
    expect(question()).toBeNull();
    await again(day);
    expect(screen.getByText('Chef · congé')).toBeTruthy();
    expect(question()).toBeNull();
    expect(sent()).toEqual([]);
  });

  it('half a day of leave is said too, and stays under « present »: never asked', async () => {
    const row = await open(entry({ absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF } }));
    expect(within(row).getByText('Chef · congé')).toBeTruthy();
    fireEvent.click(row);
    expect(question()).toBeNull();
    await waitFor(() => expect(sent()).toEqual([{ present: true }]));
  });

  it('present, half a day of leave is not said on the row: they are here', async () => {
    const tasks = [{ id: 't1', label: 'Fondations' }, { id: 't2', label: 'Murs' }];
    const row = await open(entry({ present: true, tasks, absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF } }));
    expect(within(row).getByText('Chef')).toBeTruthy();
    expect(within(row).queryByText(/congé/)).toBeNull();
  });

  it('an absence not justified is only « absent », a worker with no trade is only « congé »', async () => {
    const row = await open(entry({ absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL } }));
    expect(within(row).getByText('Chef')).toBeTruthy();
    fireEvent.click(row);
    expect(question()).toBeNull();
    await waitFor(() => expect(sent()).toEqual([{ present: true }]));
    cleanup();
    api.reset();
    expect(within(await open(entry({ qualification: null }))).getByText('congé')).toBeTruthy();
  });

  it('a validated day corrected with no leave at stake says nothing of one', async () => {
    mock.granted.add(Permission.TIMESHEET_CORRECT);
    fireEvent.click(await open(entry({ absence: null }), 'fr', { validatedAt: READ, validatedBy: 'Amel' }));
    expect(within(question()!).queryByText(WORDS.fr.corrected)).toBeNull();
  });

  it('the reasons offered: the choice under the row says the leave, once — and the tap still asks', async () => {
    mock.ready = true;
    const row = await open(entry({}));
    expect(within(row).queryByText(/congé/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Congé payé' })).toBeTruthy();
    fireEvent.click(row);
    expect(within(question()!).getByText(WORDS.fr.ask)).toBeTruthy();
    // Set again from the row: not said to be the office's.
    expect(within(question()!).queryByText(WORDS.fr.after)).toBeNull();
    expect(sent()).toEqual([]);
  });

  it('the reasons offered, on a day the reader cannot change: no choice there, so the row says it', async () => {
    mock.ready = true;
    const row = await open(entry({}), 'fr', { validatedAt: READ, validatedBy: 'Amel' });
    expect(within(row).getByText('Chef · congé')).toBeTruthy();
  });
});
