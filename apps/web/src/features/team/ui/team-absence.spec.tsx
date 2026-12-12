import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AbsenceKind, AbsencePart, Permission, siteToday, type IAttendanceDay, type IAttendanceEntry } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { TeamPage } from './team-page';

let granted = new Set<Permission>();
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
}));
// The back's step B: open here, as it will be once the PUT takes `absence`.
vi.mock('../model/absence', async (original) => ({ ...(await original<typeof import('../model/absence')>()), ATTENDANCE_ABSENCE_READY: true }));

const WS = '11111111-1111-4111-8111-111111111111';
const TODAY = siteToday(new Date());
const DAY_URL = `/worksites/${WS}/attendance/${TODAY}`;
const PUT = `${DAY_URL}/workers/karim`;
const READ = '2026-12-11T08:00:00.000Z';

const entry = (over: Partial<IAttendanceEntry>): IAttendanceEntry => ({
  workerId: 'karim',
  workerName: 'Karim Ben Salah',
  qualification: 'Chef',
  present: false,
  hours: 0,
  absence: null,
  updatedAt: READ,
  taskId: null,
  tasks: [],
  corrections: [],
  ...over,
});
const day = (one: IAttendanceEntry, over: Partial<IAttendanceDay> = {}): IAttendanceDay => ({
  worksiteId: WS,
  date: TODAY,
  validatedAt: null,
  validatedBy: null,
  entries: [one],
  ...over,
});

let api: MockAdapter;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  api = new MockAdapter(apiClient);
  granted = new Set([Permission.TIMESHEET_RECORD, Permission.TIMESHEET_MANAGE]);
});
afterEach(() => {
  api.restore();
  cleanup();
});

const kinds = async (label = 'Motif de l’absence de Karim Ben Salah') => screen.findByRole('group', { name: label });
const sent = () => api.history.put.map((call) => JSON.parse(call.data as string) as Record<string, unknown>);
const pressed = (group: HTMLElement, name: string) => within(group).getByRole('button', { name }).getAttribute('aria-pressed');

describe('why a worker is absent, on the web roll call (docs/21, step B)', () => {
  it('sets a kind on an absent worker — a whole day by default — then half of it, the presence as recorded', async () => {
    api.onGet(DAY_URL).reply(200, day(entry({})));
    api.onPut(PUT).replyOnce(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } })));
    api.onPut(PUT).reply(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF } })));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    const group = await kinds();
    expect(pressed(group, 'Pas encore qualifiée')).toBe('true');
    // No part before a kind.
    expect(screen.queryByRole('group', { name: 'Durée de l’absence de Karim Ben Salah' })).toBeNull();

    fireEvent.click(within(group).getByRole('button', { name: 'Congé payé' }));
    const parts = await screen.findByRole('group', { name: 'Durée de l’absence de Karim Ben Salah' });
    expect(pressed(parts, 'Journée')).toBe('true');
    fireEvent.click(within(parts).getByRole('button', { name: 'Demi-journée' }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()).toEqual([
      { present: false, absence: { kind: 'paid_leave', part: 'full' } },
      // Half of a leave kept: a change of the leave, sent with the day's version as read.
      { present: false, absence: { kind: 'paid_leave', part: 'half' }, expectedUpdatedAt: READ },
    ]);
  });

  it('offers half a day only to a worker present — the web’s « present in the morning, on leave in the afternoon »', async () => {
    api.onGet(DAY_URL).reply(200, day(entry({ present: true, hours: 4 })));
    api.onPut(PUT).reply(200, day(entry({ present: true, absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF } })));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    const group = await kinds('Demi-journée d’absence de Karim Ben Salah');
    expect(pressed(group, 'Aucune')).toBe('true');
    // The choice already kept sends nothing.
    fireEvent.click(within(group).getByRole('button', { name: 'Aucune' }));
    fireEvent.click(within(group).getByRole('button', { name: 'Congé sans solde' }));
    await waitFor(() => expect(sent()).toEqual([{ present: true, absence: { kind: 'unpaid_leave', part: 'half' } }]));
    // Never a whole day while present.
    expect(screen.queryByRole('group', { name: 'Durée de l’absence de Karim Ben Salah' })).toBeNull();
  });

  it('replaces a leave by « not justified » or by no reason only with the version read', async () => {
    api.onGet(DAY_URL).reply(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } })));
    api.onPut(PUT).reply(200, day(entry({})));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    fireEvent.click(within(await kinds()).getByRole('button', { name: 'Pas encore qualifiée' }));
    await waitFor(() => expect(sent()).toEqual([{ present: false, absence: null, expectedUpdatedAt: READ }]));
  });

  it('closes that choice when the version was not read, rather than send nothing in silence', async () => {
    api.onGet(DAY_URL).reply(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL }, updatedAt: undefined })));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    const group = await kinds();
    expect((within(group).getByRole('button', { name: 'Absence non justifiée' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(group).getByRole('button', { name: 'Pas encore qualifiée' }) as HTMLButtonElement).disabled).toBe(true);
    // Another leave is a change too: closed without the version. The same leave, sent again, is not.
    expect((within(group).getByRole('button', { name: 'Congé sans solde' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(group).getByRole('button', { name: 'Congé payé' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says a « Present » takes a whole day of absence off — not half a day', async () => {
    api.onGet(DAY_URL).reply(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } })));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    expect(await screen.findByText('Marqué présent, cette journée d’absence sera retirée.')).toBeTruthy();
    cleanup();
    api.onGet(DAY_URL).reply(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.HALF } })));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    await kinds();
    expect(screen.queryByText('Marqué présent, cette journée d’absence sera retirée.')).toBeNull();
  });

  it('sends a tap that takes a whole day of leave off with the version read — a leave set at the office wins over an old page', async () => {
    api.onGet(DAY_URL).reply(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } })));
    api.onPut(PUT).reply(200, day(entry({ present: true })));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    await kinds();
    fireEvent.click(screen.getAllByRole('button', { name: /Karim Ben Salah/ })[0]!);
    // Asked first (`team-leave.spec`).
    fireEvent.click(screen.getByRole('button', { name: 'Retirer le congé' }));
    await waitFor(() => expect(sent()).toEqual([{ present: true, expectedUpdatedAt: READ }]));
  });

  it('says a day changed meanwhile, and reads it again', async () => {
    api.onGet(DAY_URL).replyOnce(200, day(entry({ absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL } })));
    api.onGet(DAY_URL).reply(200, day(entry({ absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL } })));
    api.onPut(PUT).reply(409, { message: 'x', errors: [{ field: 'expectedUpdatedAt', code: 'form.errors.stale', message: 'x' }] });
    renderWithProviders(<TeamPage worksiteId={WS} />);
    fireEvent.click(within(await kinds()).getByRole('button', { name: 'Absence non justifiée' }));
    expect(await screen.findByText('Ce jour a changé entre-temps : il vient d’être relu. Vérifiez-le, puis recommencez.')).toBeTruthy();
    await waitFor(() => expect(pressed(screen.getByRole('group', { name: 'Motif de l’absence de Karim Ben Salah' }), 'Congé sans solde')).toBe('true'));
  });

  it('asks why on a validated day — the absence said in the change', async () => {
    granted.add(Permission.TIMESHEET_CORRECT);
    api.onGet(DAY_URL).reply(200, day(entry({}), { validatedAt: '2026-12-11T17:00:00.000Z' }));
    api.onPut(PUT).reply(200, day(entry({}), { validatedAt: '2026-12-11T17:00:00.000Z' }));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    fireEvent.click(within(await kinds()).getByRole('button', { name: 'Congé payé' }));
    const dialog = await screen.findByRole('dialog', { name: 'Corriger le pointage de Karim Ben Salah' });
    expect(api.history.put).toHaveLength(0);
    expect(within(dialog).getByText(/Congé payé · Journée/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Motif de la correction' }), { target: { value: 'Congé signé hier' } });
    fireEvent.click(screen.getByRole('button', { name: 'Corriger' }));
    await waitFor(() => expect(sent()).toEqual([{ present: false, absence: { kind: 'paid_leave', part: 'full' }, reason: 'Congé signé hier' }]));
  });

  it('offers nothing to whoever only reads a validated day, nor before the tap', async () => {
    api.onGet(DAY_URL).reply(200, day(entry({}), { validatedAt: '2026-12-11T17:00:00.000Z' }));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    await screen.findByText('Karim Ben Salah');
    expect(screen.queryByRole('group', { name: 'Motif de l’absence de Karim Ben Salah' })).toBeNull();
    cleanup();
    api.onGet(DAY_URL).reply(200, day(entry({ present: null, hours: null })));
    renderWithProviders(<TeamPage worksiteId={WS} />);
    await screen.findByText('Karim Ben Salah');
    expect(screen.queryByRole('group', { name: /de Karim Ben Salah$/ })).toBeNull();
  });
});
