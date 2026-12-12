import AsyncStorage from '@react-native-async-storage/async-storage';
import { Permission, type IAccessGrant } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Text } from 'react-native';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { holdAccount, keep, keptNames, read, reopen } from '@/shared/offline/device-store';
import { keptRaw } from '@/test/kept-raw';
import { goOffline, goOnline } from '@/test/network';
import { LISTS, purgeByRights, SHELVES } from './kept-under-rights';
import { SessionProvider } from '@/features/session/session-provider';
import { fetchMyAccess, usePermission } from '@/features/session/use-permission';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const A = '00000000-0000-4000-8000-00000000a001';
const B = '00000000-0000-4000-8000-00000000a002';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };
const grant = (permissions: Permission[], worksiteIds = [A, B]): IAccessGrant =>
  ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds }] }) as unknown as IAccessGrant;
const ALL = [
  Permission.WORKSITE_READ,
  Permission.CLIENT_READ,
  Permission.EQUIPMENT_READ,
  Permission.CONTRACT_READ,
  Permission.EXPENSE_RECORD,
  Permission.PURCHASE_READ,
  Permission.TIMESHEET_READ,
  Permission.JOURNAL_READ,
  Permission.MATERIAL_READ,
];
/** Each shelf, for one worksite: the attendance day carries its date after the worksite. */
const shelvesOf = (id: string) => [
  `${SHELVES.attendanceDay}${id}.2026-12-10`,
  `${SHELVES.clientContacts}${id}`,
  `${SHELVES.contractFacts}${id}`,
  `${SHELVES.deliveryOrders}${id}`,
  `${SHELVES.expenseWorkers}${id}`,
  `${SHELVES.expenseMachines}${id}.2026-12-10`,
  `${SHELVES.siteEquipment}${id}`,
  `${SHELVES.equipmentDay}${id}.2026-12-10`,
  `${SHELVES.consumptionChoices}${id}.task-1`,
  `${SHELVES.journalDay}${id}`,
  `${SHELVES.plan}${id}`,
  `${SHELVES.worksite}${id}`,
  `${SHELVES.deadline}${id}`,
  `${SHELVES.taskItems}${id}.task-1`,
  `${SHELVES.siteMaterials}${id}`,
];

async function keepAll() {
  for (const name of [...shelvesOf(A), ...shelvesOf(B)]) {
    await keep(ME.id, name, []);
  }
  await keep(ME.id, LISTS.worksites, [{ id: A, name: 'RN7' }, { id: B, name: 'Villa' }]);
}
const names = async () => [...(await keptNames(ME.id, ''))].sort();
const without = (...gone: string[]) => [...shelvesOf(A), ...shelvesOf(B), LISTS.worksites].filter((name) => !gone.some((prefix) => name.startsWith(prefix))).sort();

beforeEach(async () => {
  await AsyncStorage.clear();
  reopen(ME.id);
  holdAccount(ME.id);
  goOnline();
  await keepAll();
});

describe('what is kept under a right goes with the right — as the API asks it', () => {
  it('all still covered: nothing goes', async () => {
    await purgeByRights(ME.id, grant(ALL));
    expect(await names()).toEqual(without());
  });

  it.each([
    ['client:read', Permission.CLIENT_READ, SHELVES.clientContacts],
    ['equipment:read', Permission.EQUIPMENT_READ, SHELVES.siteEquipment],
    ['purchase:read', Permission.PURCHASE_READ, SHELVES.deliveryOrders],
    ['timesheet:read', Permission.TIMESHEET_READ, SHELVES.attendanceDay],
    ['journal:read', Permission.JOURNAL_READ, SHELVES.journalDay],
  ])('%s gone: its shelf goes on every worksite, the others stay', async (_what, permission, prefix) => {
    await purgeByRights(ME.id, grant(ALL.filter((one) => one !== permission)));
    expect(await names()).toEqual(without(prefix));
  });

  it('material:read gone: the choices and the planned materials go together', async () => {
    await purgeByRights(ME.id, grant(ALL.filter((one) => one !== Permission.MATERIAL_READ)));
    expect(await names()).toEqual(without(SHELVES.consumptionChoices, SHELVES.siteMaterials));
  });

  it('expense:record gone: the team and the machines go together', async () => {
    await purgeByRights(ME.id, grant(ALL.filter((one) => one !== Permission.EXPENSE_RECORD)));
    expect(await names()).toEqual(without(SHELVES.expenseWorkers, SHELVES.expenseMachines));
  });

  it('contract:read gone: the facts, the deadline and the task items go together', async () => {
    await purgeByRights(ME.id, grant(ALL.filter((one) => one !== Permission.CONTRACT_READ)));
    expect(await names()).toEqual(without(SHELVES.contractFacts, SHELVES.deadline, SHELVES.taskItems));
  });

  it('worksite:read gone: every shelf of every worksite goes, and the list is left empty', async () => {
    await purgeByRights(ME.id, grant(ALL.filter((one) => one !== Permission.WORKSITE_READ)));
    expect(await names()).toEqual(['worksites.list']);
    expect((await read(ME.id, LISTS.worksites))?.value).toEqual([]);
  });

  it('a list cut down to the worksites still read — its age kept', async () => {
    const before = (await read(ME.id, LISTS.worksites))!.savedAt;
    jest.spyOn(Date, 'now').mockReturnValue(before + 3_600_000);
    await purgeByRights(ME.id, grant(ALL, [A]));
    const after = await read(ME.id, LISTS.worksites);
    expect(after?.value).toEqual([{ id: A, name: 'RN7' }]);
    expect(after?.savedAt).toBe(before);
    jest.restoreAllMocks();
  });

  it('task items kept before under the task alone: purged, never read again', async () => {
    // A task's id where the worksite's goes: not one of the account's worksites.
    const before = `${SHELVES.taskItems}00000000-0000-4000-8000-0000000071a5`;
    await keep(ME.id, before, []);
    await purgeByRights(ME.id, grant(ALL));
    expect(await names()).not.toContain(before);
  });

  it('task items under the task alone: gone even under an access to every worksite', async () => {
    const before = `${SHELVES.taskItems}00000000-0000-4000-8000-0000000071a5`;
    await keep(ME.id, before, []);
    const company = { accesses: [{ profileId: 'p1', profileName: 'Direction', permissions: ALL, allWorksites: true, worksiteIds: [] }] } as unknown as IAccessGrant;
    await purgeByRights(ME.id, company);
    expect(await names()).not.toContain(before);
    expect(await names()).toEqual(without());
  });

  it('kept under a name no purge knows of: refused, in the tests as in development', async () => {
    await expect(keep(ME.id, 'x.y', 1)).rejects.toThrow('Kept under a name no purge knows of: x.y');
    // Under a shelf's prefix, without a worksite's id after it: what the purge would never read.
    await expect(keep(ME.id, `${SHELVES.plan}queue`, 1)).rejects.toThrow(`no purge knows of: ${SHELVES.plan}queue`);
    await expect(keep(ME.id, `${SHELVES.plan}${A}.queue`, 1)).resolves.toBe('kept');
    await expect(keep(ME.id, `${SHELVES.plan}${A}`, 1)).resolves.toBe('kept');
  });

  it('test/kept-raw writes the key keep would: keptNames sees it', async () => {
    await keptRaw(ME.id, `${SHELVES.plan}queue`, 1);
    expect(await keptNames(ME.id, SHELVES.plan)).toContain(`${SHELVES.plan}queue`);
    expect((await read(ME.id, `${SHELVES.plan}queue`))?.value).toBe(1);
  });

  it('a name under a prefix without a worksite’s id after it — a queue, say: never purged', async () => {
    await keptRaw(ME.id, `${SHELVES.plan}queue`, [{ own: 'entry' }]);
    await purgeByRights(ME.id, grant([]));
    expect(await names()).toContain(`${SHELVES.plan}queue`);
  });

  it('one worksite left: what was kept for the other goes, its own stays', async () => {
    await purgeByRights(ME.id, grant(ALL, [A]));
    expect(await names()).toEqual([...shelvesOf(A), 'worksites.list'].sort());
    expect((await read(ME.id, LISTS.worksites))?.value).toEqual([{ id: A, name: 'RN7' }]);
  });

  it('a right held on the other worksite only: this one’s shelf goes', async () => {
    const split = {
      accesses: [
        { profileId: 'p1', profileName: 'Lecture', permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: [A, B] },
        { profileId: 'p2', profileName: 'Pointage', permissions: [Permission.TIMESHEET_READ], allWorksites: false, worksiteIds: [B] },
      ],
    } as unknown as IAccessGrant;
    await purgeByRights(ME.id, split);
    expect(await names()).toContain(`${SHELVES.attendanceDay}${B}.2026-12-10`);
    expect(await names()).not.toContain(`${SHELVES.attendanceDay}${A}.2026-12-10`);
  });

  it('another account’s shelves: never touched', async () => {
    await keep('u2', `${SHELVES.clientContacts}${A}`, []);
    await purgeByRights(ME.id, grant([]));
    expect(await keptNames('u2', '')).toEqual([`${SHELVES.clientContacts}${A}`]);
  });
});

describe('on reading the rights from the API — with no screen of theirs open', () => {
  let api: MockAdapter;
  let renewals: MockAdapter;
  beforeEach(() => {
    api = new MockAdapter(apiClient);
    renewals = new MockAdapter(sessionClient);
    mockStore.clear();
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
  });
  afterEach(() => {
    api.restore();
    renewals.restore();
  });

  function Probe() {
    return <Text>{usePermission(Permission.WORKSITE_READ, A) ? 'reads' : 'not yet'}</Text>;
  }
  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider>
          <Probe />
        </SessionProvider>
      </QueryClientProvider>,
    );

  it('worksite:read alone: every shelf under another right goes', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ]));
    const view = await mount();
    expect(await screen.findByText('reads')).toBeTruthy();
    const onWorksiteReadAlone = [SHELVES.equipmentDay, SHELVES.plan, SHELVES.worksite];
    await waitFor(async () => expect(await names()).toEqual(['access', ...[...shelvesOf(A), ...shelvesOf(B)].filter((name) => onWorksiteReadAlone.some((prefix) => name.startsWith(prefix))), LISTS.worksites].sort()));
    await view.unmount();
  });

  it('another account held by the time the rights answer: nothing kept, nothing purged under this one', async () => {
    api.onGet(`${BASE}/me/access`).reply(() => {
      // Switched while the request was out.
      holdAccount('u2');
      return [200, grant([])];
    });
    await fetchMyAccess(ME.id);
    expect(await names()).toEqual(without());
    expect(await keptNames(ME.id, 'access')).toEqual([]);
  });

  it('at start-up, the account held at once — before « who am I » answers', async () => {
    holdAccount(null);
    // The account remembered from the last start, as the session keeps it.
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    // Never answered: the rights come first.
    api.onGet(`${BASE}/auth/me`).reply(() => new Promise(() => undefined));
    api.onGet(`${BASE}/me/access`).reply(200, grant(ALL));
    const view = await mount();
    expect(await screen.findByText('reads')).toBeTruthy();
    await waitFor(async () => expect(await keptNames(ME.id, 'access')).toEqual(['access']));
    await view.unmount();
  });

  it('the same account held: kept, and purged', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([]));
    await fetchMyAccess(ME.id);
    expect(await names()).toEqual(['access', 'worksites.list']);
  });

  it('offline, the rights read from the phone: nothing goes', async () => {
    await keep(ME.id, 'access', grant([Permission.WORKSITE_READ]));
    goOffline();
    api.onGet(`${BASE}/me/access`).networkError();
    const view = await mount();
    expect(await screen.findByText('reads')).toBeTruthy();
    expect(await names()).toContain(`client-contacts.${A}`);
    await view.unmount();
  });
});
