import { render, screen, within } from '@testing-library/react-native';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { largeTextProblems } from '@/test/large-text';
import { resetMocks } from '@/test/mocks';
import AddSheet from '@/app/compose';

jest.mock('@/features/hse/hse-ready', () => ({ HSE_READY: false }));

beforeEach(() => resetMocks());

async function sheet(locale: 'fr' | 'ar') {
  return render(
    <I18nProvider accountLocale={locale} known>
      <AddSheet />
    </I18nProvider>,
  );
}

describe('the « + » sheet, on a small phone or with a larger text', () => {
  it('scrolls: its height is fixed, its last rows stay within reach', async () => {
    const view = await sheet('fr');
    // The scroll view is the sheet itself, its rows inside.
    const root = screen.root!;
    expect(root.type).toBe('RCTScrollView');
    expect(within(root).getByText('Causerie sécurité')).toBeTruthy();
    expect(largeTextProblems()).toEqual([]);
    await view.unmount();
  });
});

describe('the « + » sheet, in the account’s language', () => {
  it('in tounsi: every row and « Bientôt » said in Arabic — no French left', async () => {
    const view = await sheet('ar');
    expect(screen.getByText('زيد')).toBeTruthy();
    expect(screen.getByText('سجّل الحضور')).toBeTruthy();
    expect(screen.getByText('دفتر الحضيرة')).toBeTruthy();
    expect(screen.getByText('بلّغ على مشكلة')).toBeTruthy();
    const said: string[] = [];
    type Node = Exclude<ReturnType<typeof screen.toJSON>, unknown[]>;
    const walk = (node: Node | string) => {
      if (typeof node === 'string') {
        said.push(node);
      } else if (node) {
        node.children?.forEach(walk);
      }
    };
    const tree = screen.toJSON();
    (Array.isArray(tree) ? tree : [tree]).forEach(walk);
    expect(said.length).toBeGreaterThan(10);
    expect(said.filter((words) => /[A-Za-zÀ-ÿ]/.test(words))).toEqual([]);
    await view.unmount();
  });

  it('in French: the same rows; the safety talk « Bientôt », disabled, while the flag is closed', async () => {
    const view = await sheet('fr');
    expect(screen.getByText('Ajouter')).toBeTruthy();
    expect(screen.getByText('Causerie sécurité').parent?.parent?.props.accessibilityState).toEqual({ disabled: true });
    expect(screen.getByText('Pointer l’équipe')).toBeTruthy();
    expect(screen.getAllByText('Bientôt')).toHaveLength(2);
    await view.unmount();
  });
});
