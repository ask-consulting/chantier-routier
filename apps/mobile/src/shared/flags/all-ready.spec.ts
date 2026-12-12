// Node's own modules, typed here only: the app's tsconfig leaves Node's types out.
const { readFileSync } = jest.requireActual<{ readFileSync(path: string, encoding: 'utf8'): string }>('fs');
const { join } = jest.requireActual<{ join(...parts: string[]): string }>('path');
declare const __dirname: string;

/** The closed flags `ALL_READY` opens — read again from their modules, the variable as given. */
function flags(variable: string | undefined, dev = true) {
  const before = { env: process.env.EXPO_PUBLIC_ALL_READY, dev: (globalThis as { __DEV__?: boolean }).__DEV__ };
  if (variable === undefined) {
    delete process.env.EXPO_PUBLIC_ALL_READY;
  } else {
    process.env.EXPO_PUBLIC_ALL_READY = variable;
  }
  (globalThis as { __DEV__?: boolean }).__DEV__ = dev;
  let read: Record<string, boolean> = {};
  jest.isolateModules(() => {
    read = {
      absence: jest.requireActual<typeof import('@/features/attendance/absence-ready')>('@/features/attendance/absence-ready').ABSENCE_KIND_READY,
      contracts: jest.requireActual<typeof import('@/features/expenses/contract-ready')>('@/features/expenses/contract-ready').SUBCONTRACTS_READY,
      equipment: jest.requireActual<typeof import('@/features/equipment-day/ready')>('@/features/equipment-day/ready').EQUIPMENT_DAY_READY,
      hse: jest.requireActual<typeof import('@/features/hse/hse-ready')>('@/features/hse/hse-ready').HSE_READY,
      links: jest.requireActual<typeof import('@/features/planning/links-ready')>('@/features/planning/links-ready').PLAN_LINKS_READY,
      position: jest.requireActual<typeof import('@/features/attendance/position/ready')>('@/features/attendance/position/ready').ROLL_CALL_POSITION_READY,
    };
  });
  if (before.env === undefined) {
    delete process.env.EXPO_PUBLIC_ALL_READY;
  } else {
    process.env.EXPO_PUBLIC_ALL_READY = before.env;
  }
  (globalThis as { __DEV__?: boolean }).__DEV__ = before.dev;
  return read;
}
// The activity feed is open for good (#610): no longer a switch of ALL_READY.
const closed = { absence: false, contracts: false, equipment: false, hse: false, links: false, position: false };

describe('ALL_READY: every closed screen at once, on a development bundle only', () => {
  it('without the variable: every flag stays closed', () => expect(flags(undefined)).toEqual(closed));

  it.each(['0', 'true', 'yes', '', ' 1'])('« %s »: closed — only « 1 » opens', (value) => expect(flags(value)).toEqual(closed));

  it('« 1 » on a development bundle: all open — but the position at the roll call, frozen by the PO', () =>
    expect(flags('1')).toEqual({ absence: true, contracts: true, equipment: true, hse: true, links: true, position: false }));

  it('« 1 » on a release build: closed all the same', () => expect(flags('1', false)).toEqual(closed));

  it('eas.json never sets it, on any profile', () => {
    const eas = readFileSync(join(__dirname, '../../../eas.json'), 'utf8');
    expect(eas).not.toContain('ALL_READY');
  });
});
