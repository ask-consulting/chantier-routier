import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_IMPORT_WARNINGS, ContractItemOrigin, Permission, type IContractImportPreview, type IContractItem } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { formatAmount } from '@/shared/lib/format';
import { renderWithProviders } from '@/test/render';
import { ContractItems } from './contract-items';

/**
 * The schedule from a spreadsheet.
 *
 *   1. **Nothing is added before it is looked at**: the file is previewed, then confirmed.
 *   2. **Every problem is said on its row and column**, and nothing can be confirmed while one is left.
 *   3. **A refused file, or a busy server, is said in words.**
 *   4. **Without the prices, the file's are said to be left out.**
 */

let granted = new Set<Permission>(Object.values(Permission));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
  useAccessGrant: () => ({}),
}));

const item: IContractItem = {
  id: 'ci-1',
  worksiteId: 'ws-1',
  number: '1',
  label: 'Déblais',
  unit: 'm3',
  contractQuantity: 100,
  origin: ContractItemOrigin.CONTRACT,
  sectionId: null,
  position: 1,
  allocated: 0,
  overAllocated: false,
  done: 0,
};

const PREVIEW = '/worksites/ws-1/contract-items/import/preview';
const IMPORT = '/worksites/ws-1/contract-items/import';
/** The import of `twoLines`: the sheet and the column it previewed, sent back. */
const IMPORT_PREVIEWED = `${IMPORT}?sheet=0&quantityColumn=4`;
const twoLines: IContractImportPreview = {
  lines: [
    { row: 3, number: '3.10', label: 'Grave concassée', unit: 'm3', contractQuantity: 1850, unitPrice: 42_500, sectionKey: null },
    { row: 4, number: '3.2', label: 'Enrobé', unit: 't', contractQuantity: 12, unitPrice: 95_000, sectionKey: null },
  ],
  problems: [],
  pricesIgnored: false,
  cleanedCells: 0,
  // One sheet, one quantity column: nothing to choose.
  sheets: [{ index: 0, name: 'BPU', itemRows: 2 }],
  sheet: 0,
  quantityColumns: [{ index: 4, header: 'Quantité' }],
  quantityColumn: 4,
  sections: [],
};

let mock: MockAdapter;

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  mock = new MockAdapter(apiClient);
  mock.onGet('/worksites/ws-1/contract-items').reply(200, [item]);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  mock.restore();
  cleanup();
});

const sheet = (name = 'bordereau.xlsx') => new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], name);

async function openAndChoose(file = sheet()) {
  renderWithProviders(<ContractItems worksiteId="ws-1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Importer' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Choisir un fichier'), { target: { files: [file] } });
  return dialog;
}

const fieldError = (status: number, field: string, code: string): [number, object] => [
  status,
  { statusCode: status, message: code, errors: [{ field, code, message: code }] },
];

describe('ContractImportDialog', () => {
  it('previews the file, then adds its items on confirmation — the file sent both times', async () => {
    mock.onPost(PREVIEW).reply(200, twoLines);
    mock.onPost(IMPORT_PREVIEWED).reply(201, { created: 2, sections: 0 });
    const dialog = await openAndChoose();

    expect(await within(dialog).findByText('2 articles à ajouter')).toBeTruthy();
    expect(within(dialog).getByText('Grave concassée')).toBeTruthy();
    expect(within(dialog).getByText('bordereau.xlsx')).toBeTruthy();
    expect(mock.history.post[0]?.data).toBeInstanceOf(FormData);
    expect((mock.history.post[0]?.data as FormData).get('file')).toBeInstanceOf(File);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Importer 2 articles' }));
    expect(await screen.findByText('2 articles importés.')).toBeTruthy();
    expect(mock.history.post.map((post) => post.url)).toEqual([PREVIEW, IMPORT_PREVIEWED]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says how many cells were cleaned', async () => {
    mock.onPost(PREVIEW).reply(200, { ...twoLines, cleanedCells: 2 });
    const dialog = await openAndChoose();

    expect(await within(dialog).findByText(/2 cellules nettoyées/)).toBeTruthy();
  });

  it('says every problem on its row and column, and confirms nothing while one is left', async () => {
    mock.onPost(PREVIEW).reply(200, {
      lines: [twoLines.lines[0]],
      problems: [
        { row: 4, field: 'contractQuantity', code: 'contractImport.errors.notANumber' },
        { row: 5, field: 'number', code: 'contractImport.errors.numberTaken' },
        { row: 6, field: 'label', code: 'form.errors.required' },
      ],
      pricesIgnored: false,
    });
    const dialog = await openAndChoose();

    expect(await within(dialog).findByText(/3 problèmes à corriger/)).toBeTruthy();
    const rows = within(dialog).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))).toEqual([
      ['4', 'Qté au marché', 'Ce n\'est pas un nombre.'],
      ['5', 'N°', 'Ce numéro existe déjà dans le bordereau.'],
      ['6', 'Désignation', expect.any(String)],
    ]);
    expect((within(dialog).getByRole('button', { name: 'Importer' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says why a file is refused, and when the server is reading another one', async () => {
    mock.onPost(PREVIEW).replyOnce(...fieldError(400, 'file', 'contractImport.errors.notXlsx'));
    const dialog = await openAndChoose(sheet('bordereau.csv'));
    expect(await within(dialog).findByText('Ce fichier n\'est pas un classeur Excel (.xlsx).')).toBeTruthy();

    mock.onPost(PREVIEW).replyOnce(...fieldError(429, 'file', 'contractImport.errors.busy'));
    fireEvent.change(within(dialog).getByLabelText('Choisir un fichier'), { target: { files: [sheet()] } });
    expect(await within(dialog).findByText(/Un autre fichier est en cours de lecture/)).toBeTruthy();
  });

  it('shows the lines refused at confirmation — a number taken meanwhile — and imports nothing', async () => {
    mock.onPost(PREVIEW).reply(200, twoLines);
    mock.onPost(IMPORT_PREVIEWED).reply(...fieldError(400, '4.number', 'contractImport.errors.numberTaken'));
    const dialog = await openAndChoose();

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Importer 2 articles' }));
    expect(await within(dialog).findByText(/1 problème à corriger/)).toBeTruthy();
    expect(within(dialog).getByText('Ce numéro existe déjà dans le bordereau.')).toBeTruthy();
    expect(screen.queryByText(/importés/)).toBeNull();
  });

  it('names the chapters the file was read with — a heading with no number, a name as text only — before importing', async () => {
    const HOSTILE = '<img src=x onerror=alert(1)>';
    mock.onPost(PREVIEW).reply(200, {
      ...twoLines,
      lines: twoLines.lines.map((line, index) => ({ ...line, sectionKey: index === 0 ? 'A' : 'row:9' })),
      sections: [
        { key: 'A', number: 'A', label: 'Chaussées', row: 2 },
        { key: 'row:9', number: null, label: HOSTILE, row: 9 },
      ],
    } satisfies IContractImportPreview);
    const dialog = await openAndChoose();

    const summary = await within(dialog).findByText('2 chapitres lus dans le fichier');
    const list = summary.closest('details')!;
    expect(within(list).getByText(/Une ligne sans unité ni quantité est lue comme un titre de chapitre/)).toBeTruthy();
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['A · Chaussées — ligne 2', `${HOSTILE} — ligne 9`]);
    expect(list.querySelector('img')).toBeNull();
  });

  it('shows no chapter block when the file names none', async () => {
    mock.onPost(PREVIEW).reply(200, twoLines);
    const dialog = await openAndChoose();
    expect(await within(dialog).findByText('2 articles à ajouter')).toBeTruthy();
    expect(dialog.querySelector('details')).toBeNull();
  });

  it('says a file naming too many chapters is refused as a whole', async () => {
    mock.onPost(PREVIEW).reply(...fieldError(400, 'file', 'contractImport.errors.tooManySections'));
    const dialog = await openAndChoose();
    expect(await within(dialog).findByText('Le fichier nomme plus de 200 chapitres.')).toBeTruthy();
  });

  it('says the file’s prices are left out for whoever does not see the worksite’s', async () => {
    granted.delete(Permission.BUDGET_READ);
    const { unitPrice: _a, ...first } = twoLines.lines[0]!;
    mock.onPost(PREVIEW).reply(200, { lines: [first], problems: [], pricesIgnored: true });
    const dialog = await openAndChoose();

    expect(await within(dialog).findByText(/Les prix du fichier sont ignorés/)).toBeTruthy();
    expect(within(dialog).queryByText('Prix unitaire')).toBeNull();
  });

  it('is not offered to whoever may not change the schedule', async () => {
    granted.delete(Permission.CONTRACT_MANAGE);
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    expect(await screen.findByText('Déblais')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Importer' })).toBeNull();
  });
});

describe('ContractImportDialog — the sheet and the quantity column (docs/28)', () => {
  const ANY_PREVIEW = /^\/worksites\/ws-1\/contract-items\/import\/preview(\?.*)?$/;
  const ANY_IMPORT = /^\/worksites\/ws-1\/contract-items\/import(\?.*)?$/;
  const HOSTILE = '<img src=x onerror=alert(1)>';
  const workbook = (sheet: number, quantityColumn: number): IContractImportPreview => ({
    ...twoLines,
    sheets: [
      { index: 0, name: 'Notice', itemRows: 0 },
      { index: 1, name: 'BPU', itemRows: 2 },
      { index: 2, name: HOSTILE, itemRows: null },
    ],
    sheet,
    quantityColumns: [
      { index: 4, header: 'Qté marché' },
      { index: 6, header: '' },
    ],
    quantityColumn,
    sections: [],
  });
  const urls = (method: 'post') => mock.history[method].map((request) => request.url);

  it('proposes, then reads the file again with the sheet or the column chosen — a new sheet’s column proposed by the API — and imports with what was previewed', async () => {
    mock.onPost(PREVIEW).reply(200, workbook(1, 6));
    mock.onPost(`${PREVIEW}?sheet=0`).reply(200, workbook(0, 6));
    mock.onPost(`${PREVIEW}?sheet=0&quantityColumn=4`).reply(200, workbook(0, 4));
    mock.onPost(`${IMPORT}?sheet=0&quantityColumn=4`).reply(201, { created: 2, sections: 0 });
    const dialog = await openAndChoose();

    const sheetField = (await within(dialog).findByLabelText('Feuille')) as HTMLSelectElement;
    expect(sheetField.value).toBe('1');
    expect([...sheetField.options].map((option) => option.textContent)).toEqual(['Notice · aucun article', 'BPU · 2 articles', HOSTILE]);
    const columnField = within(dialog).getByLabelText('Colonne de quantité') as HTMLSelectElement;
    expect([...columnField.options].map((option) => option.textContent)).toEqual(['Qté marché (colonne E)', 'Colonne G']);
    expect(columnField.value).toBe('6');

    // Another sheet: its own columns, the one chosen before not sent.
    fireEvent.change(sheetField, { target: { value: '0' } });
    await waitFor(() => expect((within(dialog).getByLabelText('Feuille') as HTMLSelectElement).value).toBe('0'));
    fireEvent.change(within(dialog).getByLabelText('Colonne de quantité'), { target: { value: '4' } });
    await waitFor(() => expect((within(dialog).getByLabelText('Colonne de quantité') as HTMLSelectElement).value).toBe('4'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Importer 2 articles' }));
    expect(await screen.findByText('2 articles importés.')).toBeTruthy();
    expect(urls('post')).toEqual([PREVIEW, `${PREVIEW}?sheet=0`, `${PREVIEW}?sheet=0&quantityColumn=4`, `${IMPORT}?sheet=0&quantityColumn=4`]);
  });

  it('shows a sheet’s name from the file as text, never as markup', async () => {
    mock.onPost(ANY_PREVIEW).reply(200, workbook(2, 6));
    const dialog = await openAndChoose();

    const sheetField = (await within(dialog).findByLabelText('Feuille')) as HTMLSelectElement;
    expect(sheetField.selectedOptions[0]?.textContent).toBe(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
  });

  it('goes back to the proposal when the file no longer has the column chosen, and imports nothing', async () => {
    mock.onPost(PREVIEW).reply(200, workbook(1, 6));
    mock.onPost(`${PREVIEW}?sheet=1&quantityColumn=4`).reply(200, workbook(1, 4));
    mock.onPost(ANY_IMPORT).reply(...fieldError(400, 'quantityColumn', 'contractImport.errors.columnUnknown'));
    const dialog = await openAndChoose();

    fireEvent.change(await within(dialog).findByLabelText('Colonne de quantité'), { target: { value: '4' } });
    await waitFor(() => expect((within(dialog).getByLabelText('Colonne de quantité') as HTMLSelectElement).value).toBe('4'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Importer 2 articles' }));

    expect(await within(dialog).findByText(/voici la proposition/)).toBeTruthy();
    await waitFor(() => expect((within(dialog).getByLabelText('Colonne de quantité') as HTMLSelectElement).value).toBe('6'));
    expect(urls('post')).toEqual([PREVIEW, `${PREVIEW}?sheet=1&quantityColumn=4`, `${IMPORT}?sheet=1&quantityColumn=4`, PREVIEW]);
    expect(within(dialog).queryByText("L'import a échoué. Réessayez.")).toBeNull();
    expect(screen.queryByText('2 articles importés.')).toBeNull();
  });

  it('offers no choice for a workbook of one sheet and one quantity column', async () => {
    mock.onPost(PREVIEW).reply(200, { ...twoLines, sheets: [{ index: 0, name: 'BPU', itemRows: 2 }], sheet: 0, quantityColumns: [{ index: 4, header: 'Quantité' }], quantityColumn: 4, sections: [] });
    const dialog = await openAndChoose();

    expect(await within(dialog).findByText('2 articles à ajouter')).toBeTruthy();
    expect(within(dialog).queryByLabelText('Feuille')).toBeNull();
    expect(within(dialog).queryByLabelText('Colonne de quantité')).toBeNull();
  });
});

describe('ContractImportDialog — the lines at 0 and the warnings (docs/28, B2)', () => {
  const zeroLine = { row: 5, number: '3.3', label: 'Bordures', unit: 'ml', contractQuantity: 0, unitPrice: 9_000, sectionKey: null, zeroQuantity: true };
  const previews = () => mock.history.post.filter((post) => post.url?.startsWith(PREVIEW)).map((post) => post.url);

  it('says the lines at 0 left out, keeps them when asked — read again with the same sheet and column — and imports with what was previewed', async () => {
    mock.onPost(PREVIEW).reply(200, { ...twoLines, zeroQuantityRows: 1 });
    mock.onPost(`${PREVIEW}?sheet=0&quantityColumn=4&includeZeroRows=true`).reply(200, { ...twoLines, lines: [...twoLines.lines, zeroLine], zeroQuantityRows: 0 });
    mock.onPost(`${IMPORT_PREVIEWED}&includeZeroRows=true`).reply(201, { created: 3, sections: 0 });
    const dialog = await openAndChoose();
    expect(await within(dialog).findByText('1 ligne à quantité 0 ne sera pas importée : souvent un article d’un autre lot.')).toBeTruthy();

    fireEvent.click(within(dialog).getByLabelText('Garder les lignes à quantité 0'));
    expect(await within(dialog).findByText('3 articles à ajouter')).toBeTruthy();
    expect(within(dialog).getByText('0 dans ce lot')).toBeTruthy();
    expect(within(dialog).getByText('Les lignes à quantité 0 sont importées à 0.')).toBeTruthy();
    expect(previews()).toEqual([PREVIEW, `${PREVIEW}?sheet=0&quantityColumn=4&includeZeroRows=true`]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Importer 3 articles' }));
    expect(await screen.findByText('3 articles importés.')).toBeTruthy();
    expect(mock.history.post.at(-1)?.url).toBe(`${IMPORT_PREVIEWED}&includeZeroRows=true`);
  });

  it('offers no choice when the file has no line at 0, and never sends the option unasked', async () => {
    mock.onPost(PREVIEW).reply(200, { ...twoLines, zeroQuantityRows: 0 });
    mock.onPost(IMPORT_PREVIEWED).reply(201, { created: 2, sections: 0 });
    const dialog = await openAndChoose();
    await within(dialog).findByText('2 articles à ajouter');
    expect(within(dialog).queryByLabelText('Garder les lignes à quantité 0')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Importer 2 articles' }));
    await screen.findByText('2 articles importés.');
    expect(mock.history.post.map((post) => post.url)).toEqual([PREVIEW, IMPORT_PREVIEWED]);
  });

  it('lists the warnings on their rows, nothing refused — the worksite’s label as text — and counts those past the bound', async () => {
    const HOSTILE = '<img src=x onerror=alert(1)>';
    mock.onPost(PREVIEW).reply(200, {
      ...twoLines,
      warnings: [
        { row: 2, code: CONTRACT_IMPORT_WARNINGS.sectionLabelDiffers, params: { label: HOSTILE } },
        { row: 3, code: CONTRACT_IMPORT_WARNINGS.unknownUnit },
        { row: 4, code: CONTRACT_IMPORT_WARNINGS.errorCellOutside },
      ],
      warningsTruncated: 2,
    } satisfies IContractImportPreview);
    const dialog = await openAndChoose();
    const summary = await within(dialog).findByText('5 points à vérifier');
    const list = summary.closest('details')!;
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      `ligne 2 — Ce chapitre existe déjà sur le chantier sous l’intitulé « \u2068${HOSTILE}\u2069 » : celui du chantier est gardé.`,
      'ligne 3 — Unité inconnue : elle est gardée telle qu’écrite.',
      'ligne 4 — Une cellule en erreur hors des colonnes lues : le fichier est peut-être abîmé à cette ligne.',
    ]);
    expect(list.querySelector('img')).toBeNull();
    expect(within(list).getByText('et 2 autres, non listés')).toBeTruthy();
    // A warning refuses nothing.
    expect((within(dialog).getByRole('button', { name: 'Importer 2 articles' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('ContractImportDialog — the totals (docs/28, B2-3), under budget:read', () => {
  const money = (millimes: number) => formatAmount(millimes, 'fr');
  const texts = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].map((node) => node.textContent);

  it('shows the totals printed beside those worked out, and says each gap — on its row, or the market sheet’s', async () => {
    mock.onPost(PREVIEW).reply(200, {
      ...twoLines,
      printedTotals: { exclTax: 80_000_000, vat: null, inclTax: null },
      totals: { exclTax: 79_767_500, vat: 15_155_825, inclTax: 94_923_325 },
      warnings: [
        { row: null, code: CONTRACT_IMPORT_WARNINGS.totalMismatch, params: { total: 'exclTax', printed: 70_000_000, computed: 79_767_500, source: 'sheet' } },
        { row: 12, code: CONTRACT_IMPORT_WARNINGS.totalMismatch, params: { total: 'exclTax', printed: 80_000_000, computed: 79_767_500 } },
      ],
    } satisfies IContractImportPreview);
    const dialog = await openAndChoose();
    const header = await within(dialog).findByText('Totaux');
    const table = header.closest('table')!;
    expect(texts(table, 'tbody tr').length).toBe(3);
    expect(texts(table, 'td')).toEqual(['Total HT', money(80_000_000), money(79_767_500), 'TVA', '—', money(15_155_825), 'Total TTC', '—', money(94_923_325)]);
    const list = within(dialog).getByText('2 points à vérifier').closest('details')!;
    expect(texts(list, 'li')).toEqual([
      `Le montant HT de la fiche du marché (${money(70_000_000)}) n’est pas le total recalculé des lignes (${money(79_767_500)}). À vérifier.`,
      `ligne 12 — Total HT imprimé : ${money(80_000_000)} ; recalculé à partir des lignes : ${money(79_767_500)}. À vérifier.`,
    ]);
  });

  it('shows no totals when the API sends none — without budget:read — and says a skipped « Total » line in its words', async () => {
    mock.onPost(PREVIEW).reply(200, { ...twoLines, warnings: [{ row: 7, code: CONTRACT_IMPORT_WARNINGS.totalRowSkipped }] });
    const dialog = await openAndChoose();
    const list = (await within(dialog).findByText('1 point à vérifier')).closest('details')!;
    expect(texts(list, 'li')).toEqual(['ligne 7 — Une ligne qui commence par « Total » a été sautée : si c’est un article, donnez-lui une unité et une quantité.']);
    expect(within(dialog).queryByText('Totaux')).toBeNull();
  });

  it('shows no preview, no choice and nothing to import when reading again for the box fails — the box and the lines never disagree', async () => {
    mock.onPost(PREVIEW).reply(200, { ...twoLines, zeroQuantityRows: 1 });
    mock.onPost(`${PREVIEW}?sheet=0&quantityColumn=4&includeZeroRows=true`).reply(503);
    const dialog = await openAndChoose();
    fireEvent.click(await within(dialog).findByLabelText('Garder les lignes à quantité 0'));
    await waitFor(() => expect(within(dialog).queryByText('2 articles à ajouter')).toBeNull());
    expect(within(dialog).queryByLabelText('Garder les lignes à quantité 0')).toBeNull();
    expect((within(dialog).getByRole('button', { name: /^Importer/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
