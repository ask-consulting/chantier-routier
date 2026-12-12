/**
 * A screen takes its entry's key from `useOneEntry`, which also refuses a
 * second press in the same instant: a key drawn by the screen itself would be
 * a second entry. Two forms draw their own, one for all their tries.
 */
const { readdirSync, readFileSync } = jest.requireActual<{
  readdirSync(path: string, options: { recursive: true }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
}>('fs');

const FEATURES = 'src/features';
const ONE_KEY_FOR_ALL_TRIES = ['deliveries/ui/delivery-screen.tsx', 'expenses/ui/expense-screen.tsx'];

it('no screen draws the key of an entry by itself', () => {
  const screens = readdirSync(FEATURES, { recursive: true }).filter((path) => /\/ui\/.*\.tsx$/.test(path) && !path.includes('.spec.'));
  const drawing = screens.filter((path) => readFileSync(`${FEATURES}/${path}`, 'utf8').includes('randomUUID'));
  expect(screens.length).toBeGreaterThan(20);
  expect(drawing.sort()).toEqual(ONE_KEY_FOR_ALL_TRIES);
  // Theirs go through the same lock.
  expect(drawing.filter((path) => !readFileSync(`${FEATURES}/${path}`, 'utf8').includes('useOneEntry()'))).toEqual([]);
});
