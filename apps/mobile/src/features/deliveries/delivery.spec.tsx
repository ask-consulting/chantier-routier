import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { useEffect } from 'react';
import { Alert, I18nManager, Platform, type AlertButton } from 'react-native';
import {
  ApiError,
  Locale,
  MaterialUnit,
  Permission,
  PurchaseOrderStatus,
  STORAGE_QUOTA_EXCEEDED,
  type IDelivery,
  type IMyWorksite,
  type IPurchaseOrder,
  type IPurchaseOrderLine,
} from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatDay } from '@/features/journal/model/day';
import { dayOf } from '@/shared/lib/site-day';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { preparePhoto } from '@/shared/lib/prepare-photo';
import { fillPhone } from '@/test/phone-full';
import { goBack, holdPreparation, manipulator, picked, resetMocks, router, searchParams } from '@/test/mocks';
import { files, File as PhoneFile, holdMoves } from '@/test/file-system';
import { goOffline, goOnline } from '@/test/network';
import { pressTwice } from '@/test/press-twice';
import { forgetAccount, forgetExpired, reopen } from '@/shared/offline/device-store';
import { sessionEnded, sessionSwitched } from '@/features/session/session-ends';
import { pendingWrites, resumeWrites, stopWrites, writeTicket } from '@/shared/offline/outbox';
import { forgetAccountPhotos, forgetExpiredPhotos, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import { DeliveryQueueProvider, useDeliveryQueue } from './offline/queue-provider';
import { readQueue } from './offline/storage';
import { isQueuedReception, nextDue, outcomeOf, splitByAge, type QueuedReception } from './offline/queue';
import {
  deliveryOf,
  formatQuantity,
  lineName,
  parseQuantity,
  previewLine,
  receivableOrders,
  remainingOf,
  sendFailure,
  validateDelivery,
  type ReceivableOrder,
} from './model/delivery';
import { DeliveryScreen } from './ui/delivery-screen';
import { DroppedReceptionsBanner } from './ui/dropped-banner';

jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));

// Each reception's key, in the order they are made: key-1, key-2…
let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `key-${(mockKeys += 1)}` }));

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };

const worksite = (id: string, name: string): IMyWorksite => ({
  id,
  code: id.toUpperCase(),
  name,
  client: null,
  plannedStartDate: null,
  plannedEndDate: null,
  health: 'ok',
  progress: 0,
  plannedProgress: 0,
  delayDays: 0,
  phases: [],
  nextSteps: [],
  memberCount: 3,
});
const RN7 = worksite('00000000-0000-4000-8000-0000000007a7', 'RN7 nord');
const VILLA = worksite('villa', 'Villa Gammarth');

const line = (id: string, over: Partial<IPurchaseOrderLine>): IPurchaseOrderLine => ({
  id,
  materialId: `m-${id}`,
  labels: { fr: 'Grave concassée 0/31,5', ar: 'حصى مكسّر' },
  label: null,
  unit: MaterialUnit.TONNE,
  quantity: 200,
  unitPrice: 45_000,
  lineTotal: 9_000_000,
  receipt: { ordered: 200, delivered: 120, remaining: 80, status: 'partial' },
  ...over,
});
const order = (id: string, over: Partial<IPurchaseOrder>): IPurchaseOrder => ({
  id,
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  supplierId: 's1',
  supplierName: 'Carrière Ben Arous',
  reference: `BC-2026-${id}`,
  status: PurchaseOrderStatus.ORDERED,
  orderedOn: '2026-11-20',
  expectedOn: '2026-12-08',
  notes: null,
  cancelledAt: null,
  cancelReason: null,
  closedAt: null,
  closeReason: null,
  lines: [line('l1', {}), line('l2', { labels: { fr: 'Sable 0/4' }, unit: MaterialUnit.CUBIC_METRE, quantity: 30, receipt: { ordered: 30, delivered: 0, remaining: 30, status: 'pending' } })],
  total: 10_000_000,
  receiptStatus: 'partial',
  ...over,
});
const GRAVEL = order('0007', { expectedOn: '2026-12-05' });
const BITUMEN = order('0009', {
  supplierName: 'Bitumes du Sahel',
  expectedOn: null,
  lines: [line('l3', { label: 'Émulsion maison', labels: {}, receipt: { ordered: 12, delivered: 0, remaining: 12, status: 'pending' } })],
});
const CANCELLED = order('0004', { status: PurchaseOrderStatus.CANCELLED, supplierName: 'Ancien fournisseur' });
const ORDERS_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/purchase-orders`;
const DELIVERIES_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/deliveries`;
const FILES_URL = `${BASE}/worksites/00000000-0000-4000-8000-0000000007a7/files`;
const RECORD_URL = `${BASE}/purchase-orders/0007/deliveries`;

const delivered = (id: string, over: Partial<IDelivery> = {}): IDelivery => ({
  id,
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  purchaseOrderId: '0007',
  orderReference: 'BC-2026-0007',
  supplierName: 'Carrière Ben Arous',
  deliveredOn: '2026-12-03',
  noteNumber: 'BL 4512',
  hasNotePhoto: true,
  notes: null,
  lines: [{ id: 'd1', orderLineId: 'l1', labels: {}, label: null, unit: MaterialUnit.TONNE, quantity: 40 }],
  ...over,
});

/** Receives on 00000000-0000-4000-8000-0000000007a7 and reads its orders; on villa, only sees the worksite. */
const RECEIVER = {
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.PURCHASE_READ, Permission.DELIVERY_RECORD, Permission.FILE_UPLOAD], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] },
    { profileId: 'p2', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['villa'] },
  ],
};
const RECEIVER_BLIND = {
  accesses: [{ profileId: 'p1', profileName: 'Pointeur', permissions: [Permission.WORKSITE_READ, Permission.DELIVERY_RECORD], allWorksites: false, worksiteIds: ['00000000-0000-4000-8000-0000000007a7'] }],
};

let api: MockAdapter;
let client: QueryClient;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockKeys = 0;
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  mockStore.set('chantia.attendance.worksite', JSON.stringify({ accountId: 'u1', worksiteId: '00000000-0000-4000-8000-0000000007a7' }));
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  answers();
  api.onGet(ORDERS_URL).reply(200, [BITUMEN, CANCELLED, GRAVEL]);
});

/** What every test reads, but the orders. */
function answers() {
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/my-worksites`).reply(200, [RN7, VILLA]);
  api.onGet(DELIVERIES_URL).reply(200, []);
}
let clock: jest.SpyInstance | undefined;
/** The phone's clock, moved forward. */
function later(ms: number) {
  const now = Date.now();
  clock?.mockRestore();
  clock = jest.spyOn(Date, 'now').mockReturnValue(now + ms);
}
afterEach(() => {
  clock?.mockRestore();
  clock = undefined;
  api.restore();
  renewals.restore();
});

/** The queue as the app holds it now. */
const probe: { queue?: ReturnType<typeof useDeliveryQueue> } = {};
function Probe() {
  const value = useDeliveryQueue();
  useEffect(() => {
    probe.queue = value;
  }, [value]);
  return null;
}

async function open(access: object = RECEIVER, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, access);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client = queries;
  return render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <DeliveryQueueProvider>
          <I18nProvider accountLocale={locale} known>
            <Probe />
            <DroppedReceptionsBanner />
            <DeliveryScreen />
          </I18nProvider>
        </DeliveryQueueProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

/** Where the reception's photo waits on the phone — in the caches on iOS, out of iCloud. */
const PHOTO_1 = 'file:///caches/chantia-photos/u1/key-1.jpg';
const WAITING = 'Gardée sur le téléphone : elle part dès que le réseau le permet.';
const LOST = 'Photo du bon perdue sur le téléphone : reprenez-la, ou envoyez sans photo.';
const kept = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));

/** Counts 40 t of gravel and photographs the note, without sending yet: offline. */
/** The network drops then comes back — each seen by the app. */
async function networkBack() {
  await act(async () => goOffline());
  await act(async () => goOnline());
}

async function receiveOffline(photo = true, said: string | RegExp = WAITING) {
  await screen.findByLabelText(GRAVEL_FIELD);
  goOffline();
  await fireEvent.changeText(screen.getByLabelText(GRAVEL_FIELD), '40');
  if (photo) {
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg', width: 1200, height: 900 }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
  }
  await fireEvent.press(screen.getByText('Enregistrer la livraison'));
  await waitFor(() => expect(screen.getAllByText(said).length).toBeGreaterThan(0));
}

const GRAVEL_FIELD = 'Quantité reçue : Grave concassée 0/31,5';
const posts = (url: string) => api.history.post.filter((call) => `${BASE}${call.url}` === url || call.url === url);

/** A quantity with its unit, isolated left to right as the screen shows it. */
const ltr = (text: string) => `\u2066${text}\u2069`;

describe('the delivery, counted', () => {
  const receivable = receivableOrders([BITUMEN, CANCELLED, GRAVEL] as unknown as ReceivableOrder[]);

  it('reads a quantity with a comma or a point, three decimals at most', () => {
    expect(parseQuantity('12,5')).toBe(12.5);
    expect(parseQuantity(' 7.250 ')).toBe(7.25);
    expect(parseQuantity('0')).toBeNull();
    expect(parseQuantity('1,2345')).toBeNull();
    expect(formatQuantity(7.5)).toBe('7,5');
  });

  it('offers only the orders still ordered, the one expected soonest first, one without a date last', () => {
    expect(receivable.map((candidate) => candidate.reference)).toEqual(['BC-2026-0007', 'BC-2026-0009']);
  });

  it('knows what is still to come on each line — for « all the rest came »', () => {
    expect(remainingOf(receivable[0]!)).toEqual({ l1: '80', l2: '30' });
  });

  it('says where a line would stand — the API’s own rule', () => {
    const gravel = receivable[0]!.lines[0]!;
    expect(previewLine(gravel, '80').status).toBe('complete');
    expect(previewLine(gravel, '50').status).toBe('partial');
    expect(previewLine(gravel, '81').status).toBe('over');
    expect(previewLine(gravel, '').status).toBe('partial');
  });

  it('names a material by the company’s own name, else the catalog’s in the language, else in French', () => {
    expect(lineName({ label: 'Émulsion maison', labels: {} }, Locale.ARABIC)).toBe('Émulsion maison');
    expect(lineName({ label: null, labels: { fr: 'Sable', ar: 'رمل' } }, Locale.ARABIC)).toBe('رمل');
    expect(lineName({ label: null, labels: { fr: 'Sable' } }, Locale.ARABIC)).toBe('Sable');
  });

  it('names the first thing wrong', () => {
    const gravel = receivable[0]!;
    expect(validateDelivery(null, {})).toBe('order');
    expect(validateDelivery(gravel, { l1: ' ', l2: '' })).toBe('nothing');
    expect(validateDelivery(gravel, { l1: 'beaucoup' })).toBe('quantity');
    expect(validateDelivery(gravel, { l1: '80' })).toBeNull();
  });

  it('sends only the lines typed, the note’s number trimmed, the photo’s file when there is one', () => {
    const gravel = receivable[0]!;
    expect(deliveryOf(gravel, { l1: '40,5', l2: '' }, '2026-12-05', '  BL 7 ', 'f1', 'k1')).toEqual({
      clientId: 'k1',
      deliveredOn: '2026-12-05',
      lines: [{ orderLineId: 'l1', quantity: 40.5 }],
      noteNumber: 'BL 7',
      noteFileId: 'f1',
    });
    expect(deliveryOf(gravel, { l2: '3' }, '2026-12-05', ' ', null, 'k2')).toEqual({
      clientId: 'k2',
      deliveredOn: '2026-12-05',
      lines: [{ orderLineId: 'l2', quantity: 3 }],
    });
  });

  it('says why a recording failed', () => {
    expect(sendFailure(new NetworkError(false))).toBe('offline');
    expect(sendFailure(new ApiError(409, 'cancelled'))).toBe('cancelled');
    expect(sendFailure(new ApiError(409, 'taken', [{ field: 'clientId', code: 'purchases.errors.clientIdTaken', message: 'taken' }]))).toBe('taken');
    expect(sendFailure(new ApiError(404, 'gone'))).toBe('gone');
    expect(sendFailure(new ApiError(400, 'bad'))).toBe('refused');
    expect(sendFailure(new ApiError(500, 'boom'))).toBe('failed');
  });
});

describe('a photo made ready to send', () => {
  it('leaves nothing of the camera’s original — its position with it — once the copy is made', async () => {
    files.set('file:///camera/IMG_1.jpg', { modificationTime: Date.now() });
    const prepared = await preparePhoto({ uri: 'file:///camera/IMG_1.jpg', width: 1200, height: 900 });
    expect(files.has('file:///camera/IMG_1.jpg')).toBe(false);
    expect(files.has(prepared.uri)).toBe(true);
  });

  it('re-encodes as a JPEG at 0.7, its long side brought down to 1600', async () => {
    await preparePhoto({ uri: 'file:///wide.jpg', width: 4000, height: 3000 });
    await preparePhoto({ uri: 'file:///tall.jpg', width: 3000, height: 4000 });
    await preparePhoto({ uri: 'file:///small.jpg', width: 800, height: 600 });
    expect(manipulator.manipulateAsync.mock.calls).toEqual([
      ['file:///wide.jpg', [{ resize: { width: 1600 } }], { compress: 0.7, format: 'jpeg' }],
      ['file:///tall.jpg', [{ resize: { height: 1600 } }], { compress: 0.7, format: 'jpeg' }],
      ['file:///small.jpg', [], { compress: 0.7, format: 'jpeg' }],
    ]);
  });
});

/** A price, in any form — never a time: « 18:45 » is not 45 DT. */
const NO_PRICE = /DT|(?<![:\d])45(?![:\d])|9 000/;

describe('DeliveryScreen, on the API', () => {
  it('opens on the worksite last worked on, with its orders — never a price, never a cancelled order', async () => {
    await open();
    expect(await screen.findByText('BC-2026-0007 · Carrière Ben Arous')).toBeTruthy();
    expect(screen.getByText('BC-2026-0009 · Bitumes du Sahel')).toBeTruthy();
    expect(screen.queryByText(/Ancien fournisseur/)).toBeNull();
    expect(screen.getByText(`Commandé ${ltr('200 t')} · déjà reçu ${ltr('120 t')}`)).toBeTruthy();
    expect(screen.getByText('Attendue le 2026-12-05')).toBeTruthy();
    expect(screen.queryByText(NO_PRICE)).toBeNull();
    // Nor held in memory: the prices the API gives a budget reader are dropped on arrival.
    const held = JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data));
    expect(held).toContain('BC-2026-0007');
    expect(held).not.toMatch(/unitPrice|lineTotal|"total"/);
  });

  it('keeps of a line’s receipt only what this app reads — never a field the API adds to it, an amount included', async () => {
    const withMore = { ...GRAVEL, lines: GRAVEL.lines.map((one) => ({ ...one, receipt: { ...one.receipt, deliveredValue: 98765 } })) };
    api.onGet(ORDERS_URL).reply(200, [BITUMEN, CANCELLED, withMore]);
    await open();
    expect(await screen.findByText('BC-2026-0007 · Carrière Ben Arous')).toBeTruthy();
    await waitFor(async () => expect(await kept()).toContain('BC-2026-0007'));
    expect(await kept()).not.toMatch(/(?<!\d)(?:98765)(?!\d)|deliveredValue/);
    const held = JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data));
    expect(held).not.toMatch(/(?<!\d)(?:98765)(?!\d)|deliveredValue/);
  });

  it('offers only the worksites where the person receives', async () => {
    await open();
    expect(await screen.findByText('RN7 nord')).toBeTruthy();
    expect(screen.queryByText('Villa Gammarth')).toBeNull();
  });

  it('opens on the worksite it was sent from', async () => {
    mockStore.delete('chantia.attendance.worksite');
    searchParams.worksite = '00000000-0000-4000-8000-0000000007a7';
    await open();
    expect(await screen.findByText('BC-2026-0007 · Carrière Ben Arous')).toBeTruthy();
  });

  it('asks which worksite when none is known', async () => {
    mockStore.delete('chantia.attendance.worksite');
    await open();
    expect(await screen.findByText('Choisissez le chantier où le camion arrive.')).toBeTruthy();
    expect(api.history.get.some((call) => call.url?.includes('/purchase-orders'))).toBe(false);
    await fireEvent.press(await screen.findByText('RN7 nord'));
    expect(await screen.findByText('BC-2026-0007 · Carrière Ben Arous')).toBeTruthy();
  });

  it('without reading the orders, says so and asks nothing', async () => {
    await open(RECEIVER_BLIND);
    expect(await screen.findByText('Vous ne pouvez pas lire les commandes de ce chantier.')).toBeTruthy();
    expect(api.history.get.some((call) => call.url?.includes('/purchase-orders') || call.url?.includes('/deliveries'))).toBe(false);
  });

  it('pressed twice in the same instant: one reception, never said « not kept »', async () => {
    const view = await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg', width: 1200, height: 900 }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    goOffline();
    await pressTwice(screen.getByText('Enregistrer la livraison'));
    expect((await screen.findAllByText(WAITING)).length).toBeGreaterThan(0);
    expect(pendingWrites()).toBe(1);
    await view.unmount();
  });

  it('flags more than ordered, and refuses an empty truck without a request', async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '95');
    expect(screen.getByText('Plus que commandé')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(GRAVEL_FIELD), '');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(screen.getByText('Indiquez au moins une quantité reçue.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('records: the note’s photo made small, kept apart, sent first, then the delivery pointing at it', async () => {
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg', width: 4000, height: 3000 }];
    api.onPost(FILES_URL).reply(201, { id: 'file-1' });
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    // What the form is made of: React Native's FormData keeps a file part as given.
    const appended = jest.spyOn(FormData.prototype, 'append');
    await open();

    await fireEvent.press(await screen.findByText('Tout le reste est arrivé'));
    await fireEvent.changeText(screen.getByLabelText('N° du bon de livraison'), ' BL 4512 ');
    await fireEvent.press(screen.getByText('Prendre'));
    expect(await screen.findByText('Bon photographié')).toBeTruthy();
    expect(manipulator.manipulateAsync).toHaveBeenCalledWith('file:///note.jpg', [{ resize: { width: 1600 } }], { compress: 0.7, format: 'jpeg' });

    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(await screen.findByText('Livraison de Carrière Ben Arous reçue contre BC-2026-0007.')).toBeTruthy();

    expect(posts(FILES_URL)).toHaveLength(1);
    expect(appended.mock.calls).toEqual([
      ['kind', 'delivery_note'],
      ['file', expect.objectContaining({ uri: PHOTO_1, type: 'image/jpeg' })],
    ]);
    appended.mockRestore();
    expect(JSON.parse(posts(RECORD_URL)[0]!.data as string)).toEqual({
      clientId: 'key-1',
      deliveredOn: siteDay(),
      lines: [
        { orderLineId: 'l1', quantity: 80 },
        { orderLineId: 'l2', quantity: 30 },
      ],
      noteNumber: 'BL 4512',
      noteFileId: 'file-1',
    });
    // Sent: nothing of it stays on the phone.
    expect(files.has(PHOTO_1)).toBe(false);
    expect(await kept()).not.toContain('key-1');
    expect(pendingWrites()).toBe(0);

    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('sends again what the API did not answer — the same key, the photo already sent', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'file-1' });
    api.onPost(RECORD_URL).replyOnce(500, { message: 'boom' }).onPost(RECORD_URL).reply(201, delivered('d-new'));
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg', width: 1200, height: 900 }];
    await open();

    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await waitFor(() => expect(posts(RECORD_URL)).toHaveLength(1));
    expect(screen.getAllByText(WAITING).length).toBeGreaterThan(0);
    expect(screen.getByText('1 réception à envoyer')).toBeTruthy();

    // Not before its time: 5 s after the first failure.
    await networkBack();
    expect(posts(RECORD_URL)).toHaveLength(1);
    later(6_000);
    await networkBack();
    expect(await screen.findByText(/reçue contre BC-2026-0007/)).toBeTruthy();
    expect(posts(FILES_URL)).toHaveLength(1);
    expect(posts(RECORD_URL).map((call) => JSON.parse(call.data as string))).toEqual([
      expect.objectContaining({ noteFileId: 'file-1', clientId: 'key-1' }),
      expect.objectContaining({ noteFileId: 'file-1', clientId: 'key-1' }),
    ]);
    expect(screen.queryByText('1 réception à envoyer')).toBeNull();
  });

  it('keeps one copy of the note: a photo taken again replaces the one before, in the caches too', async () => {
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    picked.photos = [{ uri: 'file:///camera/first.jpg', name: 'IMG_1.jpg', width: 1200, height: 900 }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    expect(files.has('file:///camera/first.jpg.jpeg')).toBe(true);

    picked.photos = [{ uri: 'file:///camera/second.jpg', name: 'IMG_2.jpg', width: 1200, height: 900 }];
    await fireEvent.press(screen.getByText('Refaire'));
    await waitFor(() => expect(files.has('file:///camera/second.jpg.jpeg')).toBe(true));
    expect(files.has('file:///camera/first.jpg.jpeg')).toBe(false);
  });

  /** A photo upload that answers only when the test says so. */
  function heldUpload() {
    let answer: () => void = () => undefined;
    api.onPost(FILES_URL).reply(
      () =>
        new Promise((resolve) => {
          answer = () => resolve([201, { id: 'file-1' }]);
        }),
    );
    return { answer: () => answer() };
  }

  it('left while its photo is made ready: no copy stays on the phone', async () => {
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    const finish = holdPreparation();
    files.set('file:///camera/late.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///camera/late.jpg', name: 'late.jpg' }];
    // Not awaited: the press ends with the photo, held until `finish`.
    const pressed = fireEvent.press(screen.getByText('Prendre'));
    await waitFor(() => expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(1));
    await screen.unmount();
    finish();
    await pressed;
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('left with its photo ready, the reception not recorded: the photo goes too', async () => {
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    files.set('file:///note.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg' }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    expect([...files.keys()]).toHaveLength(1);
    await screen.unmount();
    expect([...files.keys()]).toEqual([]);
  });

  it('not recorded for its photo, then left: the photo the form still holds goes too', async () => {
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    goOffline();
    await fireEvent.changeText(screen.getByLabelText(GRAVEL_FIELD), '40');
    files.set('file:///note.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg' }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    const move = jest.spyOn(PhoneFile.prototype, 'move').mockRejectedValue(new Error('disk is full'));
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(await screen.findByText('La réception n’a pas pu être gardée sur le téléphone. Réessayez.')).toBeTruthy();
    move.mockRestore();
    expect([...files.keys()]).toHaveLength(1);
    await screen.unmount();
    expect([...files.keys()]).toEqual([]);
  });

  it('left right after « Enregistrer », its photo still being moved: the photo stays with the reception', async () => {
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    goOffline();
    await fireEvent.changeText(screen.getByLabelText(GRAVEL_FIELD), '40');
    files.set('file:///note.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg' }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await screen.unmount();
    letGo();
    await waitFor(() => expect(files.has(PHOTO_1)).toBe(true));
  });

  it('left right after it is saved, and the photo cannot be moved: no copy stays on the phone', async () => {
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    goOffline();
    await fireEvent.changeText(screen.getByLabelText(GRAVEL_FIELD), '40');
    files.set('file:///note.jpg', { modificationTime: 0 });
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg' }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    const letGo = holdMoves();
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await screen.unmount();
    letGo('refused');
    await waitFor(() => expect([...files.keys()]).toEqual([]));
  });

  it('records nothing of a reception given up while its photo was on its way', async () => {
    const upload = heldUpload();
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();
    await receiveOffline();
    await act(async () => goOnline());
    await waitFor(() => expect(posts(FILES_URL)).toHaveLength(1));

    await fireEvent.press(screen.getByLabelText('Retirer la réception BC-2026-0007'));
    await act(async () => upload.answer());

    await waitFor(() => expect(screen.queryByText('1 réception à envoyer')).toBeNull());
    expect(posts(RECORD_URL)).toHaveLength(0);
  });

  it('records nothing when the person leaves the account while the photo is on its way — a switch or a sign-out', async () => {
    const upload = heldUpload();
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();
    await receiveOffline();
    await act(async () => goOnline());
    await waitFor(() => expect(posts(FILES_URL)).toHaveLength(1));

    // What leaving does first, before the account changes: the writes stop.
    await act(async () => stopWrites());
    await act(async () => upload.answer());

    expect(posts(RECORD_URL)).toHaveLength(0);
    resumeWrites();
  });

  it('keeps a reception made without network on the phone — never a price — and sends it when the network is back', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'file-1' });
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();
    await receiveOffline();

    expect(api.history.post).toHaveLength(0);
    expect(files.has(PHOTO_1)).toBe(true);
    expect(pendingWrites()).toBe(1);
    expect(screen.getByText('1 réception à envoyer')).toBeTruthy();
    expect(screen.getByText(`${siteDay()} · BC-2026-0007 · Carrière Ben Arous`)).toBeTruthy();
    const onPhone = await kept();
    expect(onPhone).toContain('key-1');
    expect(onPhone).not.toMatch(/(?<!\d)(?:45000)(?!\d)|unitPrice|lineTotal|"total"/);

    goOnline();
    expect(await screen.findByText(/reçue contre BC-2026-0007/)).toBeTruthy();
    expect(JSON.parse(posts(RECORD_URL)[0]!.data as string)).toEqual(expect.objectContaining({ clientId: 'key-1', noteFileId: 'file-1' }));
    expect(files.has(PHOTO_1)).toBe(false);
    expect(pendingWrites()).toBe(0);
  });

  it('the phone full: never « kept » — said to be in memory only, on the form and on its row', async () => {
    await open();
    const free = fillPhone();
    try {
      await receiveOffline(false, /^Le téléphone n’a pas pu garder cette saisie/);
      await waitFor(() => expect(screen.getAllByText(/^Le téléphone n’a pas pu garder cette saisie/)).toHaveLength(2));
      expect(screen.queryByText(WAITING)).toBeNull();
    } finally {
      free();
    }
  });

  it('says the day the orders were read when it was not today', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() - 86_400_000);
    const first = await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    clock.mockRestore();
    await first.unmount();

    goOffline();
    api.onGet(ORDERS_URL).networkError();
    await open();
    const yesterday = formatDay(dayOf(new Date(Date.now() - 86_400_000), 0), 'fr');
    expect(await screen.findByText(new RegExp(`^Hors réseau : commandes lues le ${yesterday} à \\d\\d:\\d\\d$`))).toBeTruthy();
  });

  it('counts a reception without network from the orders read last, and says when', async () => {
    // Read at a minute 45 — the time said must not pass for a price — and in
    // the past: a reading dated to come is not one the phone takes back. The
    // clock stays there until the orders are shown, hence kept: the reading is
    // dated then, whatever the load.
    const HOUR = 3_600_000;
    const at45 = Math.floor((Date.now() - 45 * 60_000) / HOUR) * HOUR + 45 * 60_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(at45);
    const first = await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    clock.mockRestore();
    await first.unmount();

    goOffline();
    api.onGet(ORDERS_URL).networkError();
    await open();
    // Tunis is a whole number of hours from UTC: the minute is the same. Read
    // before midnight on the site's clock, the day is said too.
    const day = dayOf(new Date(at45), 0) === dayOf(new Date(), 0) ? '' : `le ${formatDay(dayOf(new Date(at45), 0), 'fr')} `;
    expect(await screen.findByText(new RegExp(`^Hors réseau : commandes lues ${day}à \\d\\d:45$`))).toBeTruthy();
    expect(screen.getByLabelText(GRAVEL_FIELD)).toBeTruthy();
    expect(screen.queryByText(NO_PRICE)).toBeNull();
  });

  it('holds a reception whose photo left the phone: sent only with a new photo', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'file-2' });
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();
    await receiveOffline();
    // iOS emptied its caches.
    files.delete(PHOTO_1);

    goOnline();
    expect((await screen.findAllByText(LOST)).length).toBeGreaterThan(0);
    expect(api.history.post).toHaveLength(0);
    // Held for the person: not counted as waiting to leave on its own.
    expect(screen.getByText('1 réception à envoyer')).toBeTruthy();

    picked.photos = [{ uri: 'file:///again.jpg', name: 'IMG_2.jpg', width: 1200, height: 900 }];
    await fireEvent.press(screen.getByText('Reprendre la photo'));
    expect(await screen.findByText(/reçue contre BC-2026-0007/)).toBeTruthy();
    expect(posts(FILES_URL)).toHaveLength(1);
    expect(JSON.parse(posts(RECORD_URL)[0]!.data as string)).toEqual(expect.objectContaining({ clientId: 'key-1', noteFileId: 'file-2' }));
  });

  it('a photo retaken that cannot be moved: the reception still asks for one, no copy stays', async () => {
    await open();
    await receiveOffline();
    files.clear();
    goOnline();
    await screen.findAllByText(LOST);

    picked.photos = [{ uri: 'file:///again.jpg', name: 'IMG_2.jpg' }];
    files.set('file:///again.jpg', { modificationTime: 0 });
    const move = jest.spyOn(PhoneFile.prototype, 'move').mockRejectedValue(new Error('disk is full'));
    await fireEvent.press(screen.getByText('Reprendre la photo'));
    await waitFor(() => expect(move).toHaveBeenCalled());
    move.mockRestore();
    await waitFor(() => expect([...files.keys()]).toEqual([]));
    expect(screen.getAllByText(LOST).length).toBeGreaterThan(0);
  });

  it('sends one whose photo is lost without it only when the person says so', async () => {
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();
    await receiveOffline();
    files.delete(PHOTO_1);
    goOnline();
    await screen.findAllByText(LOST);

    await fireEvent.press(screen.getByText('Envoyer sans photo'));
    expect(await screen.findByText(/reçue contre BC-2026-0007/)).toBeTruthy();
    expect(posts(FILES_URL)).toHaveLength(0);
    const body = JSON.parse(posts(RECORD_URL)[0]!.data as string);
    expect(body.clientId).toBe('key-1');
    expect(body).not.toHaveProperty('noteFileId');
  });

  describe('the company’s space full (409 storageQuotaExceeded)', () => {
    const full = { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] };
    const bodies = () => posts(RECORD_URL).map((call) => JSON.parse(call.data as string));
    const held = async () => {
      api.onPost(RECORD_URL).reply(201, delivered('d-new'));
      await open();
      await receiveOffline();
      await networkBack();
      await screen.findAllByText(/l’espace de l’entreprise pour les fichiers est plein/);
      expect(screen.queryByText(/annulée/)).toBeNull();
    };

    it('its photo stays on the phone, nothing is sent on its own; tried again on demand, whole, under the same key', async () => {
      api.onPost(FILES_URL).replyOnce(409, full).onPost(FILES_URL).reply(201, { id: 'file-1' });
      await held();
      expect(files.has(PHOTO_1)).toBe(true);
      expect((await readQueue('u1')).queue).toEqual([expect.objectContaining({ key: 'key-1', refused: 'space' })]);
      later(10 * 60_000);
      await networkBack();
      expect([posts(FILES_URL).length, bodies().length]).toEqual([1, 0]);

      await fireEvent.press(screen.getByText('Réessayer'));
      await waitFor(() => expect(bodies()).toEqual([expect.objectContaining({ clientId: 'key-1', noteFileId: 'file-1' })]));
      await waitFor(() => expect(files.has(PHOTO_1)).toBe(false));
    });

    it('sent without its photo on demand only, under the same key: nothing was recorded under it', async () => {
      api.onPost(FILES_URL).reply(409, full);
      await held();
      await fireEvent.press(screen.getByText('Envoyer sans photo'));
      await waitFor(() => expect(bodies()).toHaveLength(1));
      expect(bodies()[0]).toMatchObject({ clientId: 'key-1' });
      expect(bodies()[0]).not.toHaveProperty('noteFileId');
      expect(posts(FILES_URL)).toHaveLength(1);
      await waitFor(() => expect(files.has(PHOTO_1)).toBe(false));
    });

    it('sent without an answer: never offered without its photo, never changed under its key', async () => {
      api.onPost(FILES_URL).reply(201, { id: 'file-1' });
      api.onPost(RECORD_URL).networkErrorOnce();
      await open();
      await receiveOffline();
      api.onPost(RECORD_URL).reply(201, delivered('d-new'));
      await networkBack();
      await waitFor(() => expect(bodies()).toHaveLength(1));
      expect(screen.queryByText('Envoyer sans photo')).toBeNull();
      await act(async () => {
        probe.queue!.sendWithoutPhoto('key-1');
        probe.queue!.retry('key-1');
      });
      expect(bodies()).toHaveLength(1);
      later(6_000);
      await networkBack();
      await waitFor(() => expect(bodies()).toHaveLength(2));
      expect(bodies()[1]).toEqual(bodies()[0]);
    });
  });

  it('says when the reception was already recorded with other content, never sends it again, and lets it go', async () => {
    api.onPost(RECORD_URL).reply(409, { message: 'taken', errors: [{ field: 'clientId', code: 'purchases.errors.clientIdTaken', message: 'taken' }] });
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    const taken = 'Cette réception est déjà enregistrée, avec un autre contenu. Voyez les dernières réceptions.';
    expect((await screen.findAllByText(taken)).length).toBeGreaterThan(0);
    expect(pendingWrites()).toBe(0);

    later(10 * 60_000);
    await networkBack();
    expect(posts(RECORD_URL)).toHaveLength(1);

    await fireEvent.press(screen.getByLabelText('Retirer la réception BC-2026-0007'));
    await waitFor(() => expect(screen.queryByText('1 réception à envoyer')).toBeNull());
    expect(await kept()).not.toContain('key-1');
  });

  it('says when the order was cancelled meanwhile', async () => {
    api.onPost(RECORD_URL).reply(409, { message: 'cancelled' });
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect((await screen.findAllByText('Cette commande a été annulée entre-temps.')).length).toBeGreaterThan(0);
  });

  it('gives up a reception past seven days, its photo with it, and says so until read', async () => {
    const first = await open();
    await receiveOffline();
    await first.unmount();

    later(8 * 24 * 3600 * 1000);
    await open();
    expect(await screen.findByText('1 réception de plus de 7 jours n’a pas pu être envoyée : elle a été retirée du téléphone.')).toBeTruthy();
    expect(files.size).toBe(0);
    expect(screen.queryByText('1 réception à envoyer')).toBeNull();
    expect(api.history.post).toHaveLength(0);

    // Not read yet: said again on the next opening.
    await screen.unmount();
    await open();
    await fireEvent.press(await screen.findByText('Compris'));
    expect(screen.queryByText(/de plus de 7 jours/)).toBeNull();
    await screen.unmount();
    await open();
    await screen.findByText('Choisir une commande').catch(() => undefined);
    expect(screen.queryByText(/de plus de 7 jours/)).toBeNull();
  });

  it('the clock set back a minute, the app opened again: the reception is still there, and leaves', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'file-1' });
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    const first = await open();
    await receiveOffline();
    await first.unmount();

    // A network or hand correction: what was kept is dated a minute ahead of the phone.
    later(-60_000);
    await open();
    goOnline();
    await waitFor(() => expect(posts(RECORD_URL)).toHaveLength(1));
    expect(JSON.parse(posts(RECORD_URL)[0]!.data as string)).toEqual(expect.objectContaining({ clientId: 'key-1', noteFileId: 'file-1' }));
    expect(screen.queryByText(/de plus de 7 jours/)).toBeNull();
    expect(pendingWrites()).toBe(0);
  });

  it('the clock set back a minute while the app is open: the reception leaves when the network is back, not a minute later', async () => {
    api.onPost(FILES_URL).reply(201, { id: 'file-1' });
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();
    await receiveOffline();

    later(-60_000);
    goOnline();
    expect(await screen.findByText(/reçue contre BC-2026-0007/)).toBeTruthy();
    expect(posts(RECORD_URL)).toHaveLength(1);
  });

  it('says so too for one without a photo, the app not opened for a week — cleared at start-up', async () => {
    const first = await open();
    await receiveOffline(false);
    await first.unmount();

    later(8 * 24 * 3600 * 1000);
    await forgetExpired();
    expect(await kept()).not.toContain('BC-2026-0007');
    await open();
    expect(await screen.findByText('1 réception de plus de 7 jours n’a pas pu être envoyée : elle a été retirée du téléphone.')).toBeTruthy();
  });

  it('says it on any screen, not only the reception’s — a lost proof the person must hear of', async () => {
    const first = await open();
    await receiveOffline();
    await first.unmount();

    later(8 * 24 * 3600 * 1000);
    api.onGet(`${BASE}/me/access`).reply(200, RECEIVER);
    await render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <DeliveryQueueProvider>
            <I18nProvider accountLocale={null} known>
              <DroppedReceptionsBanner />
            </I18nProvider>
          </DeliveryQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/^1 réception de plus de 7 jours/)).toBeTruthy();
    expect(screen.queryByLabelText(GRAVEL_FIELD)).toBeNull();
    await fireEvent.press(screen.getByText('Compris'));
    expect(screen.queryByText(/de plus de 7 jours/)).toBeNull();
  });

  it('says it is offline when the orders were never read, then reads them on retry', async () => {
    api.resetHandlers();
    answers();
    api.onGet(ORDERS_URL).networkErrorOnce().onGet(ORDERS_URL).reply(200, [GRAVEL]);
    await open();
    expect(await screen.findByText('Hors réseau, et les commandes de ce chantier n’ont pas encore été lues sur ce téléphone. Réessayez une fois en ligne.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Réessayer'));
    expect(await screen.findByText('BC-2026-0007 · Carrière Ben Arous')).toBeTruthy();
  });

  it('shows a past note’s photo only when asked, through its short link, never cached', async () => {
    api.onGet(DELIVERIES_URL).reply(200, [delivered('d1'), delivered('d2', { hasNotePhoto: false, noteNumber: null })]);
    api.onGet(`${BASE}/deliveries/d1/note`).reply(200, { url: 'https://files.test/signed?x=1', expiresAt: '2026-12-05T10:05:00Z' });
    await open();
    expect(await screen.findByText('Dernières réceptions')).toBeTruthy();
    expect(screen.getAllByText('BC-2026-0007 · 1 ligne · BL 4512')).toHaveLength(1);
    expect(api.history.get.some((call) => call.url?.endsWith('/note'))).toBe(false);

    expect(screen.getAllByText('Voir le bon')).toHaveLength(1);
    await fireEvent.press(screen.getByText('Voir le bon'));
    const photo = await screen.findByLabelText('Photo du bon, BC-2026-0007');
    expect(photo.props.source).toEqual({ uri: 'https://files.test/signed?x=1' });
    expect(photo.props.cachePolicy).toBe('none');
  });

  it('says a note’s photo gone, asked once — and offers to try again on any other failure', async () => {
    api.onGet(DELIVERIES_URL).reply(200, [delivered('d1'), delivered('d2', { noteNumber: 'BL 2' })]);
    api.onGet(`${BASE}/deliveries/d1/note`).reply(404, { statusCode: 404, message: 'x' });
    api
      .onGet(`${BASE}/deliveries/d2/note`)
      .replyOnce(500, {})
      .onGet(`${BASE}/deliveries/d2/note`)
      .replyOnce(500, {})
      .onGet(`${BASE}/deliveries/d2/note`)
      .reply(() => new Promise((resolve) => (answer = resolve)));
    let answer: (value: [number, object]) => void = () => undefined;
    await open();
    expect(await screen.findByText('Dernières réceptions')).toBeTruthy();

    await fireEvent.press(screen.getAllByText('Voir le bon')[0]!);
    expect(await screen.findByText('Photo du bon introuvable.')).toBeTruthy();
    // Gone is the answer: never asked twice, nothing to retry.
    expect(api.history.get.filter((call) => call.url?.endsWith('/d1/note'))).toHaveLength(1);

    await fireEvent.press(screen.getByText('Voir le bon'));
    expect(await screen.findByText('Le bon n’a pas pu être lu.', {}, { timeout: 5000 })).toBeTruthy();
    const asked = () => api.history.get.filter((call) => call.url?.endsWith('/d2/note')).length;
    const before = asked();
    await fireEvent.press(screen.getAllByText('Réessayer').at(-1)!);
    await waitFor(() => expect(asked()).toBe(before + 1));
    // On its way: said, and nothing to press twice.
    expect(await screen.findByText('Lecture du bon…')).toBeTruthy();
    expect(screen.queryByText('Le bon n’a pas pu être lu.')).toBeNull();
    await act(async () => answer([200, { url: 'https://files.test/signed?x=2', expiresAt: '2026-12-05T10:05:00Z' }]));
    expect((await screen.findByLabelText('Photo du bon, BC-2026-0007')).props.source).toEqual({ uri: 'https://files.test/signed?x=2' });
  });

  it('refused a note’s photo: asked once', async () => {
    api.onGet(DELIVERIES_URL).reply(200, [delivered('d1')]);
    api.onGet(`${BASE}/deliveries/d1/note`).reply(403, {});
    await open();
    await fireEvent.press(await screen.findByText('Voir le bon'));
    expect(await screen.findByText('Le bon n’a pas pu être lu.')).toBeTruthy();
    expect(api.history.get.filter((call) => call.url?.endsWith('/d1/note'))).toHaveLength(1);
  });

  it('speaks Arabic: units, materials and plurals', async () => {
    const rtl = jest.replaceProperty(I18nManager, 'isRTL', true);
    api.onGet(DELIVERIES_URL).reply(200, [delivered('d1', { lines: [] }), delivered('d2', { id: 'd2', hasNotePhoto: false })]);
    await open(RECEIVER, 'ar');
    expect(await screen.findByText(`المطلوب ${ltr('200 طن')} · اللي وصل قبل ${ltr('120 طن')}`)).toBeTruthy();
    expect(screen.getByLabelText('الكمية اللي وصلت: حصى مكسّر')).toBeTruthy();
    expect(await screen.findByText(/حتى سطر/)).toBeTruthy();
    expect(screen.getByText(/سطر واحد/)).toBeTruthy();
    rtl.restore();
  });

  it('starts another reception after one is recorded', async () => {
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await fireEvent.press(await screen.findByText('Une autre réception'));
    expect((await screen.findByLabelText(GRAVEL_FIELD)).props.value).toBe('');
    // Another reception, another key.
    await fireEvent.changeText(screen.getByLabelText(GRAVEL_FIELD), '10');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await screen.findByText('Une autre réception');
    expect(posts(RECORD_URL).map((call) => JSON.parse(call.data as string).clientId)).toEqual(['key-1', 'key-2']);
  });
});

describe('an entry not lost', () => {
  const typed = () => screen.getByLabelText(GRAVEL_FIELD).props.value as string;
  /** The orders read again, and the screen drawn with what came. */
  const again = () =>
    act(async () => {
      await client.invalidateQueries({ queryKey: ['deliveries'] });
      await new Promise((done) => setTimeout(done, 20));
    });
  const type = async () => fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
  const record = async () => {
    await type();
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await screen.findByText('Livraison de Carrière Ben Arous reçue contre BC-2026-0007.');
  };
  const NOT_READ = 'Les commandes n’ont pas pu être relues : voici les dernières lues.';
  /** A second worksite where the person receives. */
  const DEPOT = worksite('00000000-0000-4000-8000-0000000000de', 'Dépôt');
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    api.onGet(`${BASE}/my-worksites`).reply(200, [RN7, DEPOT]);
    api.onPost(RECORD_URL).reply(201, delivered('d-new'));
  });
  afterEach(() => alert.mockRestore());
  /** The answer to the last question asked. */
  const answer = (label: string) => act(async () => (alert.mock.lastCall![2] as AlertButton[]).find((button) => button.text === label)!.onPress?.());

  it('the server fails when the orders are read again: what is typed stays, the failure is said, and it can be tried again', async () => {
    await open();
    await type();
    api.onGet(ORDERS_URL).reply(500);
    await again();
    expect(typed()).toBe('40');
    expect(screen.getByText(NOT_READ)).toBeTruthy();
    api.onGet(ORDERS_URL).reply(200, [GRAVEL]);
    await fireEvent.press(screen.getByText('Réessayer'));
    await waitFor(() => expect(screen.queryByText(NOT_READ)).toBeNull());
    expect(typed()).toBe('40');
  });

  it('the same failure leaves the confirmation', async () => {
    await open();
    await record();
    api.onGet(ORDERS_URL).reply(500);
    await again();
    expect(screen.getByText('Livraison de Carrière Ben Arous reçue contre BC-2026-0007.')).toBeTruthy();
    expect(screen.getByText(NOT_READ)).toBeTruthy();
  });

  it.each([403, 404])('refused since (%s): the orders are shown no more', async (status) => {
    await open();
    await type();
    api.onGet(ORDERS_URL).reply(status);
    await again();
    expect(screen.queryByLabelText(GRAVEL_FIELD)).toBeNull();
    expect(screen.getByText('Les commandes n’ont pas pu être lues.')).toBeTruthy();
  });

  it('the order received whole leaves the list: the confirmation stays until it is closed', async () => {
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    api.onGet(ORDERS_URL).reply(200, [BITUMEN]);
    await record();
    await again();
    expect(screen.queryByText('BC-2026-0007 · Carrière Ben Arous')).toBeNull();
    expect(screen.getByText('Livraison de Carrière Ben Arous reçue contre BC-2026-0007.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Une autre réception'));
    expect(await screen.findByLabelText('Quantité reçue : Émulsion maison')).toBeTruthy();
    expect(screen.queryByText(/reçue contre/)).toBeNull();
  });

  it('the order typed on leaves the list: the form stays on it, and says so', async () => {
    await open();
    await type();
    const said = /Cette commande n’est plus dans la liste/;
    expect(screen.queryByText(said)).toBeNull();
    api.onGet(ORDERS_URL).reply(200, [BITUMEN]);
    await again();
    expect(typed()).toBe('40');
    expect(screen.getByText(said)).toBeTruthy();
  });

  it('another order now first in the list: the form stays on its own, with its figures as just read', async () => {
    await open();
    await type();
    const lines = GRAVEL.lines.map((one) => (one.id === 'l1' ? { ...one, receipt: { ...one.receipt, delivered: 130, remaining: 70 } } : one));
    api.onGet(ORDERS_URL).reply(200, [{ ...BITUMEN, expectedOn: '2026-12-01' }, { ...GRAVEL, lines }]);
    await again();
    expect(typed()).toBe('40');
    expect(screen.getByText(`Commandé ${ltr('200 t')} · déjà reçu ${ltr('130 t')}`)).toBeTruthy();
  });

  it('another order chosen: asked first — nothing lost by staying', async () => {
    await open();
    await type();
    await fireEvent.press(screen.getByText('BC-2026-0009 · Bitumes du Sahel'));
    expect(alert).toHaveBeenCalledWith('Réception non enregistrée', 'Ce que vous avez saisi sera perdu.', expect.anything());
    await answer('Continuer la saisie');
    expect(typed()).toBe('40');
    await answer('Abandonner la saisie');
    expect(screen.getByLabelText('Quantité reçue : Émulsion maison')).toBeTruthy();
    // Nothing typed on this one: no question to go back.
    alert.mockClear();
    await fireEvent.press(screen.getByText('BC-2026-0007 · Carrière Ben Arous'));
    expect(alert).not.toHaveBeenCalled();
    expect(typed()).toBe('');
  });

  it.each([
    ['the note’s number', async () => fireEvent.changeText(await screen.findByLabelText('N° du bon de livraison'), 'BL 1')],
    [
      'its photo',
      async () => {
        await screen.findByLabelText(GRAVEL_FIELD);
        picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg', width: 1200, height: 900 }];
        await fireEvent.press(screen.getByText('Prendre'));
        await screen.findByText('Bon photographié');
      },
    ],
  ])('%s alone is an entry too', async (_what, enter) => {
    await open();
    await enter();
    await fireEvent.press(screen.getByText('BC-2026-0009 · Bitumes du Sahel'));
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('another worksite chosen: asked first; the one already chosen asks nothing', async () => {
    await open({ accesses: [{ ...RECEIVER.accesses[0], worksiteIds: [RN7.id, DEPOT.id] }] });
    api.onGet(`${BASE}/worksites/${DEPOT.id}/purchase-orders`).reply(200, []);
    api.onGet(`${BASE}/worksites/${DEPOT.id}/deliveries`).reply(200, []);
    await type();
    await fireEvent.press(screen.getByText('RN7 nord'));
    await fireEvent.press(screen.getByText('BC-2026-0007 · Carrière Ben Arous'));
    expect(alert).not.toHaveBeenCalled();
    expect(typed()).toBe('40');
    await fireEvent.press(screen.getByText('Dépôt'));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(typed()).toBe('40');
    await answer('Abandonner la saisie');
    expect(await screen.findByText('Aucune commande attendue sur ce chantier.')).toBeTruthy();
    // No form there, so nothing to lose.
    await fireEvent.press(screen.getByText('RN7 nord'));
    expect(alert).toHaveBeenCalledTimes(1);
    expect((await screen.findByLabelText(GRAVEL_FIELD)).props.value).toBe('');
  });

  it('the last worksite worked on changes meanwhile: the entry stays on its own', async () => {
    await open({ accesses: [{ ...RECEIVER.accesses[0], worksiteIds: [RN7.id, DEPOT.id] }] });
    await type();
    mockStore.set('chantia.attendance.worksite', JSON.stringify({ accountId: 'u1', worksiteId: DEPOT.id }));
    await again();
    expect(typed()).toBe('40');
  });

  it('back while the photo is on its way to the queue: no question, the reception is recorded', async () => {
    const left = jest.fn();
    await open();
    await type();
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg', width: 1200, height: 900 }];
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    const release = holdMoves();
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    goBack(left);
    expect(alert).not.toHaveBeenCalled();
    expect(left).toHaveBeenCalledTimes(1);
    await act(async () => release());
    expect(await screen.findByText('Une autre réception')).toBeTruthy();
  });

  it('back: answered once the screen is gone — the session over, say — nothing goes back', async () => {
    const left = jest.fn();
    const view = await open();
    await type();
    goBack(left);
    expect(alert).toHaveBeenCalledTimes(1);
    await view.unmount();
    await answer('Abandonner la saisie');
    expect(left).not.toHaveBeenCalled();
  });

  it('back: asked while something is typed, not before, nor once it is recorded', async () => {
    const left = jest.fn();
    await open();
    await screen.findByLabelText(GRAVEL_FIELD);
    goBack(left);
    expect(left).toHaveBeenCalledTimes(1);
    await type();
    goBack(left);
    expect(left).toHaveBeenCalledTimes(1);
    await answer('Continuer la saisie');
    expect(left).toHaveBeenCalledTimes(1);
    await answer('Abandonner la saisie');
    expect(left).toHaveBeenCalledTimes(2);
    alert.mockClear();
    await record();
    goBack(left);
    expect(left).toHaveBeenCalledTimes(3);
    expect(alert).not.toHaveBeenCalled();
  });
});

describe('the reception queue', () => {
  const reception = (over: Partial<QueuedReception> = {}): QueuedReception => ({
    key: 'k1',
    worksiteId: '00000000-0000-4000-8000-0000000007a7',
    orderId: '0007',
    orderReference: 'BC-2026-0007',
    supplierName: 'Carrière Ben Arous',
    deliveredOn: '2026-12-05',
    lines: [{ orderLineId: 'l1', quantity: 40, name: 'Grave', unit: 't' }],
    withPhoto: false,
    queuedAt: 1_000,
    attempts: 0,
    nextTryAt: 1_000,
    ...over,
  });

  it('reads back only what this app writes: no key that leaves its folder, no line without quantity', () => {
    expect(isQueuedReception(reception())).toBe(true);
    expect(isQueuedReception(reception({ key: '../../documents/x' }))).toBe(false);
    expect(isQueuedReception(reception({ worksiteId: 'a/b' }))).toBe(false);
    expect(isQueuedReception(reception({ lines: [] }))).toBe(false);
    expect(isQueuedReception(reception({ lines: [{ orderLineId: 'l1', quantity: -1, name: 'G', unit: 't' }] }))).toBe(false);
    expect(isQueuedReception(reception({ refused: 'offline' as never }))).toBe(false);
    expect(isQueuedReception({ ...reception(), deliveredOn: 'demain' })).toBe(false);
  });

  it('drops what is past seven days; one dated to come — the clock set back since — is kept, its dates brought back to now', () => {
    const now = 10 * 24 * 3600 * 1000;
    const { fresh, dropped } = splitByAge([reception({ key: 'old', queuedAt: 1 }), reception({ key: 'new', queuedAt: now - 1 }), reception({ key: 'later', queuedAt: now + 1 })], now);
    expect(fresh.map((kept) => kept.key)).toEqual(['new', 'later']);
    expect(fresh[1]).toMatchObject({ queuedAt: now });
    expect(dropped.map((gone) => gone.key)).toEqual(['old']);
  });

  it('a full queue, the clock set back a minute: nothing dropped, and every one goes, in order', () => {
    const made = 10 * 24 * 3600 * 1000;
    // Made a minute apart up to `made`, one tried and waiting its 5 s; read back with the clock a minute behind:
    // the wait still runs, on the phone's clock — the others go first, it goes once over.
    const queue = [
      reception({ key: 'a', queuedAt: made - 120_000, nextTryAt: made - 120_000 }),
      reception({ key: 'b', queuedAt: made - 60_000, attempts: 1, nextTryAt: made + 5_000 }),
      reception({ key: 'c', queuedAt: made, nextTryAt: made }),
    ];
    const now = made - 60_000;
    const { fresh, dropped } = splitByAge(queue, now);
    expect(dropped).toEqual([]);
    const sent: string[] = [];
    let left = fresh;
    for (let next = nextDue(left, now); next; next = nextDue(left, now)) {
      sent.push(next.key);
      left = left.filter((one) => one !== next);
    }
    expect(sent).toEqual(['a', 'c']);
    expect(left.map((one) => one.key)).toEqual(['b']);
    expect(nextDue(left, made + 5_000)?.key).toBe('b');
  });

  it('a date more than seven days ahead — the clock set back years, a battery run flat — is brought back to now, never thrown away', () => {
    const now = 10 * 24 * 3600 * 1000;
    const ahead = now + 3 * 365 * 24 * 3600 * 1000;
    const { fresh, dropped } = splitByAge([reception({ key: 'far', queuedAt: ahead, nextTryAt: ahead })], now);
    expect(dropped).toEqual([]);
    expect(fresh).toEqual([expect.objectContaining({ key: 'far', queuedAt: now, nextTryAt: now })]);
    expect(nextDue(fresh, now)?.key).toBe('far');
    // Its seven days count from now: past them, it goes like any other.
    expect(splitByAge(fresh, now + 7 * 24 * 3600 * 1000 + 1).dropped.map((gone) => gone.key)).toEqual(['far']);
  });

  it('a wait read longer than any wait can be — the clock set back an hour — is over at once', () => {
    expect(nextDue([reception({ key: 'b', attempts: 3, nextTryAt: 3_600_000 + 20_000 })], 20_000)?.key).toBe('b');
  });

  it('sends in order, never one refused, waiting, or held for its photo', () => {
    expect(nextDue([reception({ key: 'a', refused: 'gone' }), reception({ key: 'b', photoLost: true }), reception({ key: 'c', attempts: 1, nextTryAt: 5_000 }), reception({ key: 'd' })], 2_000)?.key).toBe('d');
  });

  it('retries what may pass later, keeps for the account on 401, gives up on a refusal', () => {
    expect(outcomeOf(new NetworkError(false))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(503, 'down'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(429, 'slow'))).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(401, 'who'))).toEqual({ kind: 'session' });
    expect(outcomeOf(new ApiError(404, 'gone'))).toEqual({ kind: 'refused', reason: 'gone' });
    expect(outcomeOf(new ApiError(400, 'bad'))).toEqual({ kind: 'refused', reason: 'refused' });
  });
});

describe('the photos waiting on the phone', () => {
  it('keeps nothing for an account just left — not even a photo whose move ends after it was wiped', async () => {
    files.set('file:///tmp/late.jpg', { modificationTime: Date.now() });
    void forgetAccount('u9');
    await keepPhoto('u9', 'k1', 'file:///tmp/late.jpg');
    expect(hasPhoto('u9', 'k1')).toBe(false);
    expect(files.has('file:///tmp/late.jpg')).toBe(false);
    reopen('u9');

    // The move under way when the account is left: its folder does not come back.
    files.set('file:///tmp/slow.jpg', { modificationTime: Date.now() });
    let finish: () => void = () => undefined;
    const move = jest.spyOn(PhoneFile.prototype, 'move').mockImplementation(function (this: PhoneFile, target: PhoneFile) {
      return new Promise<void>((resolve) => {
        finish = () => {
          files.set(target.uri, { modificationTime: Date.now() });
          files.delete(this.uri);
          resolve();
        };
      });
    });
    const keeping = keepPhoto('u9', 'k2', 'file:///tmp/slow.jpg');
    void forgetAccount('u9');
    forgetAccountPhotos('u9');
    finish();
    await keeping;
    move.mockRestore();
    expect(hasPhoto('u9', 'k2')).toBe(false);
    reopen('u9');
  });

  it('lives in the caches on iOS — never backed up — and in the documents on Android', async () => {
    files.set('file:///tmp/a.jpg', { modificationTime: Date.now() });
    await keepPhoto('u1', 'k1', 'file:///tmp/a.jpg');
    expect(photoUri('u1', 'k1')).toBe('file:///caches/chantia-photos/u1/k1.jpg');
    const android = jest.replaceProperty(Platform, 'OS', 'android');
    expect(photoUri('u1', 'k1')).toBe('file:///documents/chantia-photos/u1/k1.jpg');
    android.restore();
  });

  it('never names a file outside the account’s folder', () => {
    expect(() => photoUri('u1', '../u2/k1')).toThrow();
    expect(() => photoUri('../u2', 'k1')).toThrow();
    expect(hasPhoto('u1', '../../x')).toBe(false);
  });

  it('goes with the account, and past seven days for any account', async () => {
    files.set('file:///tmp/a.jpg', { modificationTime: Date.now() });
    files.set('file:///tmp/b.jpg', { modificationTime: Date.now() });
    await keepPhoto('u1', 'k1', 'file:///tmp/a.jpg');
    await keepPhoto('u2', 'k2', 'file:///tmp/b.jpg');
    // Moved, not copied: nothing of the note stays where signing out would not reach.
    expect(files.has('file:///tmp/a.jpg')).toBe(false);
    forgetAccountPhotos('u1');
    expect(hasPhoto('u1', 'k1')).toBe(false);
    expect(hasPhoto('u2', 'k2')).toBe(true);
    forgetExpiredPhotos(Date.now() + 8 * 24 * 3600 * 1000);
    expect(hasPhoto('u2', 'k2')).toBe(false);
  });
});

describe('when the session ends', () => {
  afterEach(() => {
    resumeWrites();
  });

  it('stops every send, whatever the reason — an expired session too, so nothing is tried again under the next one', () => {
    for (const reason of ['expired', 'signed-out'] as const) {
      resumeWrites();
      const clearCache = jest.fn();
      sessionEnded(reason, 'u1', clearCache);
      expect(writeTicket()).toBeNull();
      expect(clearCache).toHaveBeenCalled();
    }
  });

  it('keeps the photos of an expired session for the same account, and lets them go on a sign-out or a switch', () => {
    files.set(photoUri('u1', 'k1'), { modificationTime: Date.now() });
    sessionEnded('expired', 'u1', () => undefined);
    expect(hasPhoto('u1', 'k1')).toBe(true);
    sessionSwitched('u1', () => undefined);
    expect(hasPhoto('u1', 'k1')).toBe(false);
    reopen('u1');
  });
});
