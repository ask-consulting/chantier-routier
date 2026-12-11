import AsyncStorage from '@react-native-async-storage/async-storage';
import { ControlResult, ExpenseType, HseEventKind, Locale, SignatureMode, type ActivityKind, type ActivityParams, type IActivityItem, type IActivityPage } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { apiClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { MESSAGES, translate } from '@/shared/i18n/i18n';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { activityKey } from './api';
import { activityLine, momentLabel, raisedUnit, WORDED_KINDS, type WordedKind } from './model/activity-text';
import { ACTIVITY_FEED_READY } from './ready';
import { ActivityFeed } from './ui/activity-feed';

const BASE = 'https://api.test';
const URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/activity`;
/** A line, worded — `null` (a kind not worded) fails here, never passes as an empty line. */
jest.mock('@chantia/shared', () => {
  const actual = jest.requireActual<typeof import('@chantia/shared')>('@chantia/shared');
  // Shared, once docs/36's kinds are in: it lets `hse.reported` through; the phone has no words for it yet.
  return { ...actual, knownActivity: (item: { kind: string }) => (item.kind === 'hse.reported' ? item : actual.knownActivity(item as never)) };
});

const bare = (text: string | null) => {
  expect(text).not.toBeNull();
  return text!.replace(/[\u2068\u2069]/g, '');
};

const SAMPLE: { [K in WordedKind]: ActivityParams[K] } = {
  'timesheet.validated': { date: '2026-12-07', present: 12, absent: 2 },
  'timesheet.corrected': { date: '2026-12-05' },
  'task.done': {},
  'task.reopened': {},
  'quantity.recorded': { quantity: 120, unit: 'ml', pkStartM: 1200, pkEndM: null },
  'control.checked': { result: ControlResult.REFUSED, photoCount: 1 },
  'expense.recorded': { type: ExpenseType.FUEL },
  'expense.cancelled': { type: ExpenseType.REPAIR },
  'consumption.recorded': { quantity: 12.5, unit: 't' },
  'equipment.assigned': { from: '2026-12-08', to: '2026-12-20' },
  'equipment.released': { date: '2026-12-20' },
  'equipment.logged': { date: '2026-12-09', hours: 7.5 },
  'plan.edited': { action: 'moved', start: '2026-12-10', end: '2026-12-24' },
  'delivery.received': { quantity: 30, unit: 't', order: 'BC 2026-0042' },
  'journal.noted': { date: '2026-12-07' },
  'measurement.submitted': { number: 3, periodEnd: '2026-11-30' },
  'measurement.signed': { number: 3, mode: SignatureMode.OFFLINE },
  'measurement.refused': { number: 3 },
  'hse.reported': { kind: HseEventKind.ACCIDENT },
  'safety_talk.held': { topic: 'heat' },
};
const ev = (id: string, kind: ActivityKind = 'task.done', label = 'Bordures'): IActivityItem =>
  ({
    id,
    kind,
    occurredAt: '2026-12-07T09:00:00.000Z',
    actor: { id: 'u2', label: 'Hedi Jaziri' },
    task: { id: 't1', label },
    subjectLabel: 'Grave 0/20',
    subjectId: null,
    params: SAMPLE[kind as WordedKind],
  }) as IActivityItem;
const page = (items: unknown[], nextCursor: string | null = null): IActivityPage => ({ items: items as IActivityPage['items'], nextCursor, trackedSince: '2026-12-01' });

let api: MockAdapter;
let client: QueryClient;
beforeEach(async () => {
  resetMocks();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
});
afterEach(() => api.restore());

async function open(locale: 'fr' | 'ar' = 'fr') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider accountLocale={locale} known>
        <ActivityFeed accountId="u1" worksiteId="00000000-0000-4000-8000-0000000007a7" />
      </I18nProvider>
    </QueryClientProvider>,
  );
}
const lines = () => screen.queryAllByText(/marquée faite|rouverte/).map((node) => bare(String(node.props.children)));

/** The kinds that leave a missing plan line unsaid rather than dashed: an expense of the whole worksite. */
const NO_LINE_SAID: ReadonlySet<ActivityKind> = new Set(['expense.recorded', 'expense.cancelled']);

describe('the worksite’s activity', () => {
  it('is open, now that the API serves it (docs/26 §6)', () => {
    expect(ACTIVITY_FEED_READY).toBe(true);
  });

  it.each(['fr', 'ar'] as const)('words every kind in %s, with nothing left unfilled and no raw code', (locale) => {
    const t = (key: string, values?: Record<string, string | number>) => translate(locale as Locale, key, values);
    expect(Object.keys(SAMPLE).sort()).toEqual([...WORDED_KINDS].sort());
    for (const kind of WORDED_KINDS) {
      const line = bare(activityLine(ev('e', kind), locale, t));
      expect(line).not.toMatch(/[{}]|activity\.|offline|refused|fuel|moved/);
      expect(line.length).toBeGreaterThan(5);
    }
    const kinds = (MESSAGES[locale as Locale].activity as { kinds: object }).kinds;
    expect(Object.keys(kinds)).toHaveLength(Object.keys(SAMPLE).length);
  });

  it('says a quantity with its one PK, a paper visa, and a count in Arabic’s own forms', () => {
    const fr = (key: string, values?: Record<string, string | number>) => translate(Locale.FRENCH, key, values);
    const ar = (key: string, values?: Record<string, string | number>) => translate(Locale.ARABIC, key, values);
    expect(bare(activityLine(ev('q', 'quantity.recorded'), 'fr', fr))).toBe('120 ml de « Grave 0/20 » sur « Bordures » (PK 1+200)');
    expect(bare(activityLine(ev('m', 'measurement.signed'), 'fr', fr))).toBe('Attachement n° 3 visé sur papier');
    const two = { ...ev('p', 'timesheet.validated'), params: { date: '2026-12-07', present: 2, absent: 0 } } as IActivityItem;
    expect(bare(activityLine(two, 'ar', ar))).toContain('زوز حاضرين، حتى حد غايب');
  });

  it('an expense of the whole worksite: no « sur « — » », in both languages; with its plan line, said', () => {
    const fr = (key: string, values?: Record<string, string | number>) => translate(Locale.FRENCH, key, values);
    const ar = (key: string, values?: Record<string, string | number>) => translate(Locale.ARABIC, key, values);
    const loose = { ...ev('e', 'expense.recorded'), task: null } as IActivityItem;
    expect(bare(activityLine(loose, 'fr', fr))).toBe('Dépense enregistrée : Carburant');
    expect(bare(activityLine({ ...loose, kind: 'expense.cancelled' } as IActivityItem, 'ar', ar))).not.toMatch(/على|—/);
    expect(bare(activityLine({ ...loose, task: { id: 't1', label: 'Bordures' } }, 'fr', fr))).toBe('Dépense enregistrée : Carburant, sur « Bordures »');
  });

  it('units as people read them: a material’s word agreed with its number, a contract’s square and cube raised, any other as kept', () => {
    const fr = (key: string, values?: Record<string, string | number>) => translate(Locale.FRENCH, key, values);
    const withUnit = (kind: ActivityKind, unit: string, quantity: number) => ({ ...ev('u', kind), params: { ...ev('u', kind).params, unit, quantity } }) as IActivityItem;
    expect(bare(activityLine(withUnit('consumption.recorded', 'bag', 6), 'fr', fr))).toMatch(/^6 sacs de /);
    expect(bare(activityLine(withUnit('delivery.received', 'bag', 1), 'fr', fr))).toMatch(/: 1 sac de /);
    expect(bare(activityLine(withUnit('quantity.recorded', 'm2', 120), 'fr', fr))).toMatch(/^120 m² de /);
    expect(bare(activityLine(withUnit('quantity.recorded', 'م3', 5), 'fr', fr))).toMatch(/^5 م³ de /);
    expect(bare(activityLine(withUnit('quantity.recorded', 'ml', 120), 'fr', fr))).toMatch(/^120 ml de /);
    expect(raisedUnit('m22')).toBe('m22');
    expect(raisedUnit('km2')).toBe('km²');
  });

  it.each([Locale.FRENCH, Locale.ARABIC])('%s: a plan line never names a person — the line’s own label, or a dash; a worker only on a corrected day (docs/26 §1)', (locale) => {
    const t = (key: string, values?: Record<string, string | number>) => translate(locale, key, values);
    const lang = locale === Locale.FRENCH ? 'fr' : 'ar';
    // A worker's name as the subject, an account's as the actor.
    const named = (kind: ActivityKind, task: IActivityItem['task']) =>
      ({ ...ev('n', kind), actor: { id: 'u1', label: 'Hedi Account' }, subjectLabel: 'Karim Worker', task }) as IActivityItem;
    const times = (text: string, name: string) => text.split(name).length - 1;
    // Each kind's departure from the rule, by name: none expected.
    const off = (Object.keys(SAMPLE) as ActivityKind[]).flatMap((kind) => {
      const withLine = bare(activityLine(named(kind, { id: 't1', label: 'Bordures T2' }), lang, t));
      const without = bare(activityLine(named(kind, null), lang, t));
      return [
        // The account is said beside the line, never inside it.
        withLine.includes('Hedi Account') || without.includes('Hedi Account') ? `${kind}: the account` : null,
        // Without a plan line, its place is a dash — never the subject put there.
        times(without, 'Karim Worker') !== times(withLine, 'Karim Worker') ? `${kind}: the subject in the line's place` : null,
        // An expense of the whole worksite says no plan line at all (as the web, #694); every other kind, a dash.
        withLine.includes('Bordures T2') && !NO_LINE_SAID.has(kind) && !without.includes('—') ? `${kind}: no dash` : null,
        NO_LINE_SAID.has(kind) && (without.includes('—') || without.includes('«')) ? `${kind}: a plan line said where there is none` : null,
      ].filter((one) => one !== null);
    });
    expect(off).toEqual([]);
    const corrected = bare(activityLine(named('timesheet.corrected', { id: 't1', label: 'Bordures T2' }), lang, t));
    expect(corrected).toContain('Karim Worker');
    expect(corrected).not.toContain('Bordures T2');
  });

  it('a safety report: its kind alone, in both languages — never a victim, a severity or a name, even one the API would send', () => {
    const fr = (key: string, values?: Record<string, string | number>) => translate(Locale.FRENCH, key, values);
    const ar = (key: string, values?: Record<string, string | number>) => translate(Locale.ARABIC, key, values);
    const report = (kind: string) => ({ ...ev('r', 'hse.reported'), subjectLabel: 'Hedi Blessé', params: { kind, severity: 'serious' } }) as unknown as IActivityItem;
    expect(bare(activityLine(report(HseEventKind.ACCIDENT), 'fr', fr))).toBe('Accident déclaré');
    expect(bare(activityLine(report(HseEventKind.NEAR_MISS), 'fr', fr))).toBe('Presqu’accident déclaré');
    expect(bare(activityLine(report(HseEventKind.NEAR_MISS), 'ar', ar))).toBe('«كان باش يصير حادث» تصرّح بيه');
    expect(activityLine(report('fire'), 'fr', fr)).toBeNull();
  });

  it('a safety talk held: its topic, « autre sujet » for a free text — never the text itself', () => {
    const fr = (key: string, values?: Record<string, string | number>) => translate(Locale.FRENCH, key, values);
    const ar = (key: string, values?: Record<string, string | number>) => translate(Locale.ARABIC, key, values);
    const talk = (topic: string) => ({ ...ev('s', 'safety_talk.held'), params: { topic, text: 'Notes privées' } }) as unknown as IActivityItem;
    expect(bare(activityLine(talk('heat'), 'fr', fr))).toBe('Causerie sécurité tenue : chaleur');
    expect(bare(activityLine(talk('other'), 'fr', fr))).toBe('Causerie sécurité tenue : autre sujet');
    expect(bare(activityLine(talk('traffic'), 'ar', ar))).toBe('حديث السلامة تعمل: حركة الكراهب والكميونات والإشارات');
    expect(activityLine(talk('weather'), 'fr', fr)).toBeNull();
  });

  it.each([
    ['fr', 'Pointage d’un ouvrier du 5 déc. 2026 corrigé'],
    ['ar', 'الحضور متاع خدّام نهار'],
  ] as const)('a timesheet corrected for a worker not named (no timesheet:read, or deleted): « a worker », never a dash — %s (as the web, #713)', (lang, said) => {
    const t = (key: string, values?: Record<string, string | number>) => translate(lang as Locale, key, values);
    const line = bare(activityLine({ ...ev('c', 'timesheet.corrected'), subjectLabel: null } as IActivityItem, lang, t));
    expect(line).toContain(said);
    expect(line).not.toContain('—');
  });

  it('says a contract’s « u » as pieces, agreed with its number, whatever its case or spaces; another unit as typed (as the web, #713)', () => {
    const fr = (key: string, values?: Record<string, string | number>) => translate(Locale.FRENCH, key, values);
    const ar = (key: string, values?: Record<string, string | number>) => translate(Locale.ARABIC, key, values);
    const quantity = (unit: string, value: number) => ({ ...ev('q', 'quantity.recorded'), params: { ...SAMPLE['quantity.recorded'], unit, quantity: value } }) as IActivityItem;
    // Said as a material's pieces, in the words of `unitsCounted.piece` (the web's, #713) — never « u » as typed.
    expect(bare(activityLine(quantity(' U ', 120), 'fr', fr))).toBe(bare(activityLine(quantity('piece', 120), 'fr', fr)));
    expect(bare(activityLine(quantity('u', 1), 'fr', fr))).toBe(bare(activityLine(quantity('piece', 1), 'fr', fr)));
    expect(bare(activityLine(quantity('u', 120), 'ar', ar))).toMatch(/^120 وحدة /);
    expect(bare(activityLine(quantity('ens', 2), 'fr', fr))).toMatch(/^2 ens de /);
    // A thousand and more: a narrow space between thousands in Arabic too, never `Intl`’s « 1.200 » (shared’s formatQuantity, #714).
    expect(bare(activityLine(quantity('t', 1200.5), 'ar', ar))).toMatch(/^1\u202f200,5 /);
    expect(bare(activityLine(quantity('t', 1200.5), 'fr', fr))).toMatch(/^1\u202f200,5 /);
  });

describe('one delivery, one block (as the web, #709)', () => {
  /** A delivery line as the API writes it: one per material, a millisecond apart, newest first in the feed. */
  const line = (id: string, ms: number, subject: string, over: { order?: string | null; actor?: string } = {}) =>
    ({
      ...ev(id, 'delivery.received'),
      occurredAt: new Date(Date.parse('2026-12-07T09:00:00.000Z') + ms).toISOString(),
      actor: { id: over.actor ?? 'u2', label: 'Hedi Jaziri' },
      subjectLabel: subject,
      params: { quantity: 30, unit: 't', order: over.order === undefined ? 'BC-42' : over.order },
    }) as IActivityItem;
  const texts = () => screen.queryAllByText(/Livraison reçue|^• /).map((node) => bare(String(node.props.children)));

  it('the lines of one order, one author, within a second: one block, the materials in the order’s order, who and when once', async () => {
    api.onGet(URL).replyOnce(200, page([line('d3', 2, 'Sable'), line('d2', 1, 'Gravier'), line('d1', 0, 'Grave 0/20')]));
    const view = await open();
    expect(await screen.findByText(/Livraison reçue/)).toBeTruthy();
    expect(texts()).toEqual(['Livraison reçue (bon BC-42) :', '• 30 t de Grave 0/20', '• 30 t de Gravier', '• 30 t de Sable']);
    expect(screen.getAllByText(/Hedi Jaziri\u2069 ·/)).toHaveLength(1);
    await view.unmount();
  });

  it('never together: without an order, another order, another author, or past a second from the block’s first line', async () => {
    api.onGet(URL).replyOnce(
      200,
      page([
        line('e6', 1300, 'Ciment'),
        line('e5', 700, 'Sable'),
        line('e4', 0, 'Gravier'),
        // A millisecond from Gravier, the same order: another author only.
        line('e3', -1, 'Bordures', { actor: 'u9' }),
        // A millisecond from Bordures, the same author: another order only.
        line('e2', -2, 'Pavés', { order: 'BC-43', actor: 'u9' }),
        line('e1', -9000, 'Tuyaux', { order: null }),
        line('e0', -9001, 'Regards', { order: null }),
      ]),
    );
    const view = await open();
    expect(await screen.findByText(/Ciment/)).toBeTruthy();
    // Ciment starts the block: Sable is 0.6 s from it, Gravier 1.3 s — past the second, even 0.7 s from Sable.
    expect(texts()).toEqual(['Livraison reçue (bon BC-42) :', '• 30 t de Sable', '• 30 t de Ciment', 'Livraison reçue : 30 t de Gravier (bon BC-42)', 'Livraison reçue : 30 t de Bordures (bon BC-42)', 'Livraison reçue : 30 t de Pavés (bon BC-43)', 'Livraison reçue : 30 t de Tuyaux', 'Livraison reçue : 30 t de Regards']);
    await view.unmount();
  });

  it('says the time of its first line, as the web — never the newest’s, a minute later', async () => {
    // 08:59:59.700 and 09:00:00.200: one delivery, across the minute.
    api.onGet(URL).replyOnce(200, page([line('d2', 200, 'Gravier'), line('d1', -300, 'Sable')]));
    const view = await open();
    expect(await screen.findByText(/Livraison reçue/)).toBeTruthy();
    const first = momentLabel('2026-12-07T08:59:59.700Z', 'fr');
    expect(first).not.toBe(momentLabel('2026-12-07T09:00:00.200Z', 'fr'));
    expect(String(screen.getByText(/Hedi Jaziri\u2069 ·/).props.children)).toContain(first);
    await view.unmount();
  });

  it('in tounsi: the same pieces of the sentence', async () => {
    api.onGet(URL).replyOnce(200, page([line('d2', 1, 'رمل'), line('d1', 0, 'حصى')]));
    const view = await open('ar');
    expect(await screen.findByText(/سلعة وصلت/)).toBeTruthy();
    expect(screen.queryAllByText(/سلعة وصلت|^• /).map((node) => bare(String(node.props.children)))).toEqual(['سلعة وصلت (بون BC-42):', '• 30 طن من حصى', '• 30 طن من رمل']);
    await view.unmount();
  });
});

describe('the worksite’s activity, unworded kinds', () => {
  it('skips a kind shared knows and this phone has no words for yet — never a raw code (docs/26, docs/36)', async () => {
    const unworded = { ...ev('h', 'task.done'), kind: 'permit.signed', params: { number: 2 } } as unknown as IActivityItem;
    expect(activityLine(unworded, 'fr', (key) => key)).toBeNull();
    api.onGet(URL).replyOnce(200, page([ev('a2', 'task.done', 'Caniveaux'), unworded, ev('a1', 'task.reopened')]));
    const view = await open();
    expect(await screen.findByText(/Caniveaux/)).toBeTruthy();
    expect(lines()).toEqual(['« Caniveaux » marquée faite', '« Bordures » rouverte']);
    // Two rows, two names: the skipped one left no blank row.
    expect(screen.getAllByText(/Hedi Jaziri\u2069 ·/)).toHaveLength(2);
    expect(screen.queryAllByText(/permit|activity\./)).toEqual([]);
    await view.unmount();
  });
});

  it('shows the events newest first, who and when — a kind it does not know, or params off the contract, skipped', async () => {
    api.onGet(URL).replyOnce(200, page([ev('a2', 'task.done', 'Caniveaux'), { ...ev('x', 'task.done'), kind: 'weather.changed' }, { ...ev('y', 'task.done'), params: { why: 'x' } }, ev('a1', 'task.reopened')]));
    const view = await open();
    expect(await screen.findByText(/Caniveaux/)).toBeTruthy();
    expect(lines()).toEqual(['« Caniveaux » marquée faite', '« Bordures » rouverte']);
    expect(screen.getAllByText(/Hedi Jaziri\u2069 ·/)).toHaveLength(2);
    expect(screen.getByText('Suivie depuis le 1 déc. 2026')).toBeTruthy();
    expect(screen.getByText('C’est tout : le fil commence là.')).toBeTruthy();
    await view.unmount();
  });

  it('who did it: « Chantia » for nobody, « Un compte » for an account named by nothing — never a blank', async () => {
    api.onGet(URL).replyOnce(200, page([{ ...ev('a3'), actor: { id: 'u3', label: '' } }, { ...ev('a2'), actor: { id: 'u4', label: '  ' } }, { ...ev('a1'), actor: null }]));
    const view = await open();
    expect(await screen.findAllByText(/^\u2068Un compte\u2069 ·/)).toHaveLength(2);
    expect(screen.getAllByText(/^\u2068Chantia\u2069 ·/)).toHaveLength(1);
    expect(screen.queryAllByText(/^\u2068\s*\u2069 ·/)).toHaveLength(0);
    await view.unmount();
    api.onGet(URL).replyOnce(200, page([{ ...ev('a1'), actor: { id: 'u3', label: '' } }]));
    const ar = await open('ar');
    expect(await screen.findByText(/^\u2068حساب\u2069 ·/)).toBeTruthy();
    await ar.unmount();
  });

  it('« Voir plus » reads the next page by its cursor', async () => {
    api.onGet(URL, { params: { limit: 20 } }).replyOnce(200, page([ev('a2')], 'k1'));
    api.onGet(URL, { params: { limit: 20, cursor: 'k1' } }).replyOnce(200, page([ev('a1', 'task.reopened')]));
    const view = await open();
    await fireEvent.press(await screen.findByText('Voir plus'));
    expect(await screen.findByText(/rouverte/)).toBeTruthy();
    expect(screen.queryByText('Voir plus')).toBeNull();
    await view.unmount();
  });

  it('« Actualiser »: the new events first, each once, the pages after kept; past a page, from the new page alone', async () => {
    api.onGet(URL, { params: { limit: 20 } }).replyOnce(200, page([ev('a2', 'task.done', 'Bordures')], 'k1'));
    api.onGet(URL, { params: { limit: 20, cursor: 'k1' } }).replyOnce(200, page([ev('a1', 'task.done', 'Regards')]));
    api.onGet(URL, { params: { limit: 20 } }).replyOnce(200, page([ev('a3', 'task.done', 'Caniveaux'), ev('a2', 'task.done', 'Bordures')], 'k1'));
    api.onGet(URL, { params: { limit: 20 } }).replyOnce(200, page([ev('a9', 'task.done', 'Trottoirs')], 'k9'));
    const view = await open();
    await fireEvent.press(await screen.findByText('Voir plus'));
    await screen.findByText(/Regards/);
    await fireEvent.press(screen.getByText('Actualiser'));
    await screen.findByText(/Caniveaux/);
    expect(lines()).toEqual(['« Caniveaux » marquée faite', '« Bordures » marquée faite', '« Regards » marquée faite']);
    const held = client.getQueryData<{ pages: unknown[]; pageParams: unknown[] }>(activityKey('u1', '00000000-0000-4000-8000-0000000007a7'))!;
    expect(held.pages).toHaveLength(held.pageParams.length);

    await fireEvent.press(screen.getByText('Actualiser'));
    await screen.findByText(/Trottoirs/);
    expect(lines()).toEqual(['« Trottoirs » marquée faite']);
    await view.unmount();
  });

  it('offline: says it reads online, asks nothing, keeps nothing', async () => {
    goOffline();
    const view = await open();
    expect(await screen.findByText('L’activité se lit en ligne : rien n’est gardé sur le téléphone.')).toBeTruthy();
    expect(api.history.get).toEqual([]);
    const kept = client.getQueryCache().find({ queryKey: activityKey('u1', '00000000-0000-4000-8000-0000000007a7') })!;
    expect(kept.options).toMatchObject({ networkMode: 'online', gcTime: 60_000 });
    await view.unmount();
  });

  it('a failed read: said, and tried again on demand', async () => {
    api.onGet(URL).replyOnce(500).onGet(URL).replyOnce(200, page([ev('a1')]));
    const view = await open();
    await fireEvent.press(await screen.findByText('Réessayer'));
    expect(await screen.findByText(/marquée faite/)).toBeTruthy();
    await view.unmount();
  });

  it('in tounsi', async () => {
    api.onGet(URL).replyOnce(200, page([ev('a1', 'journal.noted')]));
    const view = await open('ar');
    expect(await screen.findByText(/ملاحظة في كرّاس الحضيرة/)).toBeTruthy();
    expect(screen.getByText('حدّث')).toBeTruthy();
    await view.unmount();
  });
});
