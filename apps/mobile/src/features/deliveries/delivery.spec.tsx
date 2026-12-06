import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { I18nManager } from 'react-native';
import {
  ApiError,
  Locale,
  MaterialUnit,
  Permission,
  PurchaseOrderStatus,
  type IDelivery,
  type IMyWorksite,
  type IPurchaseOrder,
  type IPurchaseOrderLine,
} from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { siteDay } from '@/features/attendance/model/attendance';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, NetworkError, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { preparePhoto } from '@/shared/lib/prepare-photo';
import { manipulator, picked, resetMocks, router, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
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
const RN7 = worksite('rn7', 'RN7 nord');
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
  worksiteId: 'rn7',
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
const ORDERS_URL = `${BASE}/worksites/rn7/purchase-orders`;
const DELIVERIES_URL = `${BASE}/worksites/rn7/deliveries`;
const FILES_URL = `${BASE}/worksites/rn7/files`;
const RECORD_URL = `${BASE}/purchase-orders/0007/deliveries`;

const delivered = (id: string, over: Partial<IDelivery> = {}): IDelivery => ({
  id,
  worksiteId: 'rn7',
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

/** Receives on rn7 and reads its orders; on villa, only sees the worksite. */
const RECEIVER = {
  accesses: [
    { profileId: 'p1', profileName: 'Chef', permissions: [Permission.WORKSITE_READ, Permission.PURCHASE_READ, Permission.DELIVERY_RECORD, Permission.FILE_UPLOAD], allWorksites: false, worksiteIds: ['rn7'] },
    { profileId: 'p2', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['villa'] },
  ],
};
const RECEIVER_BLIND = {
  accesses: [{ profileId: 'p1', profileName: 'Pointeur', permissions: [Permission.WORKSITE_READ, Permission.DELIVERY_RECORD], allWorksites: false, worksiteIds: ['rn7'] }],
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
  mockStore.set('chantia.attendance.worksite', JSON.stringify({ accountId: 'u1', worksiteId: 'rn7' }));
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
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(access: object = RECEIVER, locale: string | null = null) {
  api.onGet(`${BASE}/me/access`).reply(200, access);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client = queries;
  await render(
    <QueryClientProvider client={queries}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          <DeliveryScreen />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

const GRAVEL_FIELD = 'Quantité reçue : Grave concassée 0/31,5';
const posts = (url: string) => api.history.post.filter((call) => `${BASE}${call.url}` === url || call.url === url);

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

describe('DeliveryScreen, on the API', () => {
  it('opens on the worksite last worked on, with its orders — never a price, never a cancelled order', async () => {
    await open();
    expect(await screen.findByText('BC-2026-0007 · Carrière Ben Arous')).toBeTruthy();
    expect(screen.getByText('BC-2026-0009 · Bitumes du Sahel')).toBeTruthy();
    expect(screen.queryByText(/Ancien fournisseur/)).toBeNull();
    expect(screen.getByText('Commandé 200 t · déjà reçu 120 t')).toBeTruthy();
    expect(screen.getByText('Attendue le 2026-12-05')).toBeTruthy();
    expect(screen.queryByText(/DT|45|9 000/)).toBeNull();
    // Nor held in memory: the prices the API gives a budget reader are dropped on arrival.
    const held = JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data));
    expect(held).toContain('BC-2026-0007');
    expect(held).not.toMatch(/unitPrice|lineTotal|"total"/);
  });

  it('offers only the worksites where the person receives', async () => {
    await open();
    expect(await screen.findByText('RN7 nord')).toBeTruthy();
    expect(screen.queryByText('Villa Gammarth')).toBeNull();
  });

  it('opens on the worksite it was sent from', async () => {
    mockStore.delete('chantia.attendance.worksite');
    searchParams.worksite = 'rn7';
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

  it('flags more than ordered, and refuses an empty truck without a request', async () => {
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '95');
    expect(screen.getByText('Plus que commandé')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText(GRAVEL_FIELD), '');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(screen.getByText('Indiquez au moins une quantité reçue.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('records: the note’s photo made small and sent first, then the delivery pointing at it', async () => {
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
      ['file', expect.objectContaining({ uri: 'file:///note.jpg.jpeg', type: 'image/jpeg' })],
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

    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('sends the photo once: a retry after a failed delivery points at the file already sent', async () => {
    picked.photos = [{ uri: 'file:///note.jpg', name: 'IMG_1.jpg', width: 1200, height: 900 }];
    api.onPost(FILES_URL).reply(201, { id: 'file-1' });
    api.onPost(RECORD_URL).replyOnce(500, { message: 'boom' }).onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();

    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(await screen.findByText('L’enregistrement a échoué. Réessayez.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(await screen.findByText(/reçue contre BC-2026-0007/)).toBeTruthy();
    expect(posts(FILES_URL)).toHaveLength(1);
    // The same reception twice: the same photo, the same key — the API records it once.
    expect(posts(RECORD_URL).map((call) => JSON.parse(call.data as string))).toEqual([
      expect.objectContaining({ noteFileId: 'file-1', clientId: 'key-1' }),
      expect.objectContaining({ noteFileId: 'file-1', clientId: 'key-1' }),
    ]);
  });

  it('sends a retaken photo anew', async () => {
    picked.photos = [{ uri: 'file:///first.jpg', name: 'a.jpg', width: 100, height: 100 }];
    api.onPost(FILES_URL).replyOnce(201, { id: 'file-1' }).onPost(FILES_URL).reply(201, { id: 'file-2' });
    api.onPost(RECORD_URL).replyOnce(500, {}).onPost(RECORD_URL).reply(201, delivered('d-new'));
    await open();

    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Prendre'));
    await screen.findByText('Bon photographié');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await screen.findByText('L’enregistrement a échoué. Réessayez.');

    picked.photos = [{ uri: 'file:///second.jpg', name: 'b.jpg', width: 100, height: 100 }];
    await fireEvent.press(screen.getByText('Refaire'));
    await waitFor(() => expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(2));
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    await screen.findByText(/reçue contre BC-2026-0007/);
    expect(posts(RECORD_URL).map((call) => JSON.parse(call.data as string).noteFileId)).toEqual(['file-1', 'file-2']);
  });

  it('records nothing without network, and says so', async () => {
    api.onPost(RECORD_URL).networkError();
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(await screen.findByText('Pas de réseau : rien n’est enregistré. Réessayez une fois en ligne.')).toBeTruthy();
  });

  it('says when the reception was already recorded with other content', async () => {
    api.onPost(RECORD_URL).reply(409, { message: 'taken', errors: [{ field: 'clientId', code: 'purchases.errors.clientIdTaken', message: 'taken' }] });
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(await screen.findByText('Cette réception est déjà enregistrée, avec un autre contenu. Voyez les dernières réceptions.')).toBeTruthy();
  });

  it('says when the order was cancelled meanwhile', async () => {
    api.onPost(RECORD_URL).reply(409, { message: 'cancelled' });
    await open();
    await fireEvent.changeText(await screen.findByLabelText(GRAVEL_FIELD), '40');
    await fireEvent.press(screen.getByText('Enregistrer la livraison'));
    expect(await screen.findByText('Cette commande a été annulée entre-temps.')).toBeTruthy();
  });

  it('says it is offline when the orders cannot be read, then reads them on retry', async () => {
    api.resetHandlers();
    answers();
    api.onGet(ORDERS_URL).networkErrorOnce().onGet(ORDERS_URL).reply(200, [GRAVEL]);
    await open();
    expect(await screen.findByText('Hors réseau : la réception se fait en ligne pour l’instant.')).toBeTruthy();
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

  it('speaks Arabic: units, materials and plurals', async () => {
    const rtl = jest.replaceProperty(I18nManager, 'isRTL', true);
    api.onGet(DELIVERIES_URL).reply(200, [delivered('d1', { lines: [] }), delivered('d2', { id: 'd2', hasNotePhoto: false })]);
    await open(RECEIVER, 'ar');
    expect(await screen.findByText('المطلوب 200 طن · المستلم سابقا 120 طن')).toBeTruthy();
    expect(screen.getByLabelText('الكمية المستلمة: حصى مكسّر')).toBeTruthy();
    expect(await screen.findByText(/لا أسطر/)).toBeTruthy();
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
