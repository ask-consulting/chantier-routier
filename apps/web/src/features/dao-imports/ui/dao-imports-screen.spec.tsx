import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAO_IMPORT_ERRORS, DAO_IMPORT_FAILURES, DAO_IMPORT_LIMITS, Permission, type IDaoImport, type IDaoImportSummary } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { DAO_READING_POLL_MS, pollWhileReading } from '../api/dao-imports.queries';
import { checkDaoFiles, DOCUMENT_LIMITS, SHEET_LIMITS, sortChosen } from '../model/dao-files';

/**
 * « Lire un DAO » (docs/28, screen 0; docs/29).
 *
 *   1. **Nothing is sent that the API would refuse by its size or count**, and the API's refusal is said in words.
 *   2. **A draft being read is asked again every 3 s, and only then**: never once it is read, nor while the tab is hidden.
 *   3. **A failure is said by its key, never by a word from the provider**, and « Relire » reads it again.
 *   4. **A name from a file is text only.**
 */

const state = vi.hoisted(() => ({ held: new Set<string>(), query: '', push: vi.fn() }));
vi.mock('@/features/auth', () => ({
  usePermissionEverywhere: (permission: string) => state.held.has(permission),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/dao-imports',
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams(state.query),
}));
import { StubClientPicker } from './client-picker.stub';
import { DaoImportsScreen } from './dao-imports-screen';

const ID = '0b9a3c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d';
const HOSTILE = '<img src=x onerror=alert(1)>.pdf';
const draft = (over: Partial<IDaoImport> = {}): IDaoImport => ({
  id: ID,
  status: 'reading',
  failure: null,
  files: [{ id: 'f-1', kind: 'pdf', originalName: 'DAO RN7.pdf', size: 1_000, pages: null, truncated: false }],
  createdAt: '2026-12-08T09:00:00.000Z',
  createdBy: { id: 'u-1', name: 'Amel K.' },
  lot: null,
  proposal: null,
  worksiteId: null,
  validatedAt: null,
  ...over,
});
const summary = (over: Partial<IDaoImportSummary> = {}): IDaoImportSummary => {
  const { proposal: _proposal, ...rest } = draft();
  return { ...rest, itemCount: null, ...over };
};
const sized = (name: string, size: number) => {
  const file = new File(['x'], name);
  Object.defineProperty(file, 'size', { value: size });
  return file;
};
const MB = 1024 * 1024;
const refusal = (code: string) => [400, { message: 'x', errors: [{ field: 'files', code, message: 'x' }] }] as const;

let api: MockAdapter;
beforeEach(() => {
  state.held = new Set([Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE]);
  state.query = '';
  state.push.mockReset();
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
  vi.useRealTimers();
  focusManager.setFocused(undefined);
});

const choose = (files: File[]) => fireEvent.change(screen.getByLabelText('Ajouter des documents'), { target: { files } });
const chooseSheet = (files: File[]) => fireEvent.change(screen.getByLabelText('Ajouter l’Excel'), { target: { files } });
/** A file's name is isolated in the words around it: compared without the marks. */
const bare = (text: string | null | undefined) => (text ?? '').replace(/[\u2066-\u2069]/g, '');
const removeButton = (name: string) => screen.getByRole('button', { name: (accessible) => bare(accessible) === `Retirer ${name}` });
const said = (words: string) => screen.getByText((_, element) => element?.tagName === 'LI' && bare(element.textContent) === words);
const sendButton = () => screen.getByRole('button', { name: 'Lancer la lecture' }) as HTMLButtonElement;
const gets = () => api.history.get.filter((call) => call.url === `/dao-imports/${ID}`).length;

describe('the files checked before they are sent', () => {
  it('takes PDF or Word documents, one at least and five at most, and one Excel at most — within their bytes', () => {
    const pdf = sized('dao.pdf', 1);
    const word = sized('CPS.DOCX', 1);
    const sheet = sized('bpu.xlsx', 1);
    expect(checkDaoFiles([pdf], [])).toEqual({ files: [pdf] });
    expect(checkDaoFiles([word], [])).toEqual({ files: [word] });
    expect(checkDaoFiles([pdf, word], [sheet])).toEqual({ files: [pdf, word, sheet] });
    expect(checkDaoFiles([], [])).toEqual({ refused: 'noDocument' });
    expect(checkDaoFiles([], [sheet])).toEqual({ refused: 'noDocument' });
    expect(checkDaoFiles(Array.from({ length: DOCUMENT_LIMITS.files + 1 }, (_, index) => sized(`${index}.pdf`, 1)), [])).toEqual({ refused: 'tooManyDocuments' });
    expect(checkDaoFiles([pdf], [sheet, sized('b.xlsx', 1)])).toEqual({ refused: 'tooManySheets' });
    expect(checkDaoFiles([sized('dao.pdf', DOCUMENT_LIMITS.bytes + 1)], [])).toEqual({ refused: 'tooLarge' });
    expect(checkDaoFiles([sized('cps.docx', DOCUMENT_LIMITS.bytes + 1)], [])).toEqual({ refused: 'tooLarge' });
    expect(checkDaoFiles([pdf], [sized('bpu.xlsx', SHEET_LIMITS.bytes + 1)])).toEqual({ refused: 'tooLarge' });
    // Each within its bound, the whole past the draft's.
    const third = Math.ceil(DAO_IMPORT_LIMITS.draftBytes / 3) + 1;
    expect(checkDaoFiles([sized('a.pdf', third), sized('b.pdf', third), sized('c.pdf', third)], [])).toEqual({ refused: 'tooLarge' });
  });

  it('puts each file where it belongs — an Excel among the documents moved to its place — and sets aside an old Word or another kind', () => {
    const sorted = sortChosen([sized('dao.pdf', 1), sized('cps.docx', 1), sized('bpu.xlsx', 1), sized('rc.doc', 1), sized('plan.dwg', 1)], 'documents');
    expect(sorted.documents.map((file) => file.name)).toEqual(['dao.pdf', 'cps.docx', 'rc.doc']);
    expect(sorted.sheets.map((file) => file.name)).toEqual(['bpu.xlsx']);
    expect(sorted.moved).toEqual([{ name: 'bpu.xlsx', to: 'sheet' }]);
    expect(sorted.rejected).toEqual([{ name: 'plan.dwg' }]);
    expect(sortChosen([sized('dao.pdf', 1)], 'sheet').moved).toEqual([{ name: 'dao.pdf', to: 'documents' }]);
  });

  it('asks again every 3 s while the draft is read, and only then', () => {
    expect(pollWhileReading(draft())).toBe(DAO_READING_POLL_MS);
    expect(pollWhileReading(draft({ status: 'ready' }))).toBe(false);
    expect(pollWhileReading(draft({ status: 'failed' }))).toBe(false);
    expect(pollWhileReading(undefined)).toBe(false);
  });
});

describe('« Lire un DAO » — the upload and the list', () => {
  it('sends the documents and the Excel as one draft — documents first — then opens it', async () => {
    api.onGet('/dao-imports').reply(200, []);
    api.onPost('/dao-imports').reply(201, draft());
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    choose([sized('dao.pdf', 10), sized('cps.docx', 10)]);
    chooseSheet([sized('bpu.xlsx', 10)]);
    fireEvent.click(sendButton());
    await waitFor(() => expect(state.push).toHaveBeenCalledWith(`/dao-imports?draft=${ID}`));
    const sent = api.history.post[0]?.data as FormData;
    expect(sent.getAll('files').map((file) => (file as File).name)).toEqual(['dao.pdf', 'cps.docx', 'bpu.xlsx']);
  });

  it('takes a PDF alone, and a Word alone', async () => {
    api.onGet('/dao-imports').reply(200, []);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    choose([sized('dao.pdf', 10)]);
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(removeButton('dao.pdf'));
    choose([sized('cps.docx', 10)]);
    expect(sendButton().disabled).toBe(false);
  });

  it('shows each file with its kind in words, its name as text only, its size — and « Retirer » takes it out', async () => {
    api.onGet('/dao-imports').reply(200, []);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    choose([sized('<img src=x onerror=alert(1)>.pdf', 1536), sized('cps.docx', 3 * MB)]);
    chooseSheet([sized('bpu.xlsx', 10)]);
    const documents = within(screen.getByRole('region', { name: 'Documents du DAO' }));
    expect(documents.getByText('<img src=x onerror=alert(1)>.pdf')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    expect(documents.getByText('PDF')).toBeTruthy();
    expect(documents.getByText('Word')).toBeTruthy();
    expect(documents.getByText(/1,5\s*ko/)).toBeTruthy();
    expect(documents.getByText(/3\s*Mo/)).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Bordereau en Excel (facultatif)' })).getByText('Excel')).toBeTruthy();
    fireEvent.click(removeButton('cps.docx'));
    expect(screen.queryByText('cps.docx')).toBeNull();
  });

  it('moves an Excel dropped among the documents to its place, and says so', async () => {
    api.onGet('/dao-imports').reply(200, []);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    choose([sized('dao.pdf', 10), sized('bpu.xlsx', 10)]);
    expect(said('« bpu.xlsx » est un Excel : il est rangé dans le bordereau.')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Bordereau en Excel (facultatif)' })).getByText('bpu.xlsx')).toBeTruthy();
  });

  it('takes a Word 97 .doc as a document, shown as Word — and refuses another kind', async () => {
    api.onGet('/dao-imports').reply(200, []);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    choose([sized('RC.DOC', 10), sized('plan.dwg', 10)]);
    const documents = within(screen.getByRole('region', { name: 'Documents du DAO' }));
    expect(documents.getByText('RC.DOC')).toBeTruthy();
    expect(documents.getByText('Word')).toBeTruthy();
    expect(said('« plan.dwg » n’est ni un PDF, ni un Word, ni un Excel : il n’est pas ajouté.')).toBeTruthy();
    expect(screen.queryByText(/ancien Word/)).toBeNull();
    expect(sendButton().disabled).toBe(false);
  });

  it('refuses an Excel alone, and six documents — the limits from shared', async () => {
    api.onGet('/dao-imports').reply(200, []);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    chooseSheet([sized('bpu.xlsx', 10)]);
    expect(screen.getByText('Ajoutez au moins un document PDF ou Word : l’Excel seul ne suffit pas.')).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    choose(Array.from({ length: DOCUMENT_LIMITS.files + 1 }, (_, index) => sized(`${index}.pdf`, 1)));
    expect(screen.getByText(`${DOCUMENT_LIMITS.files} documents PDF ou Word au plus : retirez-en.`)).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    expect(api.history.post).toEqual([]);
  });

  it('sends nothing past its bounds, and says why — the API’s refusal too', async () => {
    api.onGet('/dao-imports').reply(200, []);
    api.onPost('/dao-imports').reply(...refusal(DAO_IMPORT_ERRORS.fileType));
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    choose([sized('dao.pdf', DOCUMENT_LIMITS.bytes + 1)]);
    expect(screen.getByText(`Un document de ${Math.round(DOCUMENT_LIMITS.bytes / MB)} Mo au plus, un Excel de ${Math.round(SHEET_LIMITS.bytes / MB)} Mo, ${Math.round(DAO_IMPORT_LIMITS.draftBytes / MB)} Mo en tout : retirez des pièces ou allégez les fichiers (un PDF compressé, par exemple).`)).toBeTruthy();
    expect(sendButton().disabled).toBe(true);
    expect(api.history.post).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /^Retirer/ }));

    // Named .pdf, but not one by its content: the API says so.
    choose([sized('dao.pdf', 10)]);
    fireEvent.click(sendButton());
    expect(await screen.findByText('Seuls des PDF, des Word (.doc ou .docx) et un Excel (.xlsx) sont acceptés.')).toBeTruthy();
    expect(state.push).not.toHaveBeenCalled();

    // The company's space full: the files' own refusal, a 409 on `file`.
    api.onPost('/dao-imports').reply(409, { message: 'x', errors: [{ field: 'file', code: 'form.errors.storageQuotaExceeded', message: 'x' }] });
    fireEvent.click(sendButton());
    expect(await screen.findByText('L’espace de fichiers de l’entreprise est plein : ce dossier n’est pas envoyé. Dites-le à votre administrateur, puis réessayez.')).toBeTruthy();

    // Another upload of the company under way: 429, said whatever its code, and nothing opened.
    api.onPost('/dao-imports').reply(429, { message: 'x', errors: [{ field: 'files', code: 'daoImport.errors.anything', message: 'x' }] });
    fireEvent.click(sendButton());
    expect(await screen.findByText('Un autre DAO est en cours d’envoi pour l’entreprise : réessayez dans un moment.')).toBeTruthy();
    expect(state.push).not.toHaveBeenCalled();

    // A code of another route is never the upload's: said generically, not with that route's words.
    api.onPost('/dao-imports').reply(...refusal(DAO_IMPORT_ERRORS.readAgainSpent));
    fireEvent.click(sendButton());
    expect(await screen.findByText('L’envoi n’a pas abouti. Réessayez.')).toBeTruthy();
    expect(screen.queryByText(/déjà été relu/)).toBeNull();
  });

  it('lists the drafts, a file’s name as text only — and offers no upload to whoever may not make a worksite', async () => {
    state.held = new Set([Permission.CONTRACT_MANAGE]);
    api.onGet('/dao-imports').reply(200, [summary({ status: 'ready', itemCount: 312, files: [{ id: 'f-1', kind: 'pdf', originalName: HOSTILE, size: 1, pages: 40, truncated: false }] })]);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    const name = await screen.findByText(HOSTILE);
    const row = name.closest('tr')!;
    expect(row.querySelector('img')).toBeNull();
    expect(within(row).getByText('Lu')).toBeTruthy();
    expect(within(row).getByText('312')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lancer la lecture' })).toBeNull();
    fireEvent.click(within(row).getAllByRole('button')[0]!);
    expect(state.push).toHaveBeenCalledWith(`/dao-imports?draft=${ID}`);
  });

  it('says which document was read in part — in the list and on the draft, its name as text only — and nothing for the others', async () => {
    const files: IDaoImport['files'] = [
      { id: 'f-1', kind: 'doc', originalName: HOSTILE, size: 1, pages: 600, truncated: true },
      { id: 'f-2', kind: 'pdf', originalName: 'CPS RN7.pdf', size: 1, pages: 40, truncated: false },
      { id: 'f-3', kind: 'xlsx', originalName: 'BPU.xlsx', size: 1, pages: null, truncated: false },
    ];
    api.onGet('/dao-imports').reply(200, [summary({ status: 'ready', itemCount: 3, files })]);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    const row = (await screen.findByText(HOSTILE)).closest('tr')!;
    expect(row.querySelector('img')).toBeNull();
    expect(within(row).getAllByText('lu en partie')).toHaveLength(1);
    expect(within(row).getByText(HOSTILE).closest('li')!.textContent).toContain('lu en partie');
    cleanup();

    api.onGet(`/dao-imports/${ID}`).reply(200, draft({ status: 'ready', files, proposal: { lots: [], facts: {}, sections: [], items: [], printedTotals: undefined } }));
    state.query = `draft=${ID}`;
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    const alerts = (await screen.findAllByText(/a été lu en partie : des lignes peuvent manquer/)).map((node) => bare(node.closest('[role="alert"],[role="status"]')?.textContent ?? node.parentElement?.textContent));
    expect(alerts).toEqual([`${HOSTILE} a été lu en partie : des lignes peuvent manquer, vérifiez-les dans le document.`]);
    expect(document.querySelector('img')).toBeNull();
  });

  it('says nothing read in part while a draft is still read, nor once it failed', async () => {
    const files: IDaoImport['files'] = [{ id: 'f-1', kind: 'doc', originalName: 'RC.doc', size: 1, pages: 600, truncated: true }];
    for (const over of [{ status: 'reading' as const }, { status: 'failed' as const, failure: DAO_IMPORT_FAILURES.costCap }]) {
      api.onGet(`/dao-imports/${ID}`).reply(200, draft({ ...over, files }));
      state.query = `draft=${ID}`;
      renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
      expect(await screen.findByText('RC.doc')).toBeTruthy();
      expect(screen.queryByText(/a été lu en partie/)).toBeNull();
      cleanup();
      api.reset();
    }
  });

  it('opens the list for an address naming no draft', async () => {
    state.query = 'draft=../../users';
    api.onGet('/dao-imports').reply(200, []);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    expect(await screen.findByText('Aucun brouillon')).toBeTruthy();
    expect(api.history.get.map((call) => call.url)).toEqual(['/dao-imports']);
  });
});

describe('« Lire un DAO » — one draft', () => {
  beforeEach(() => {
    state.query = `draft=${ID}`;
  });

  it('asks again every 3 s while it is read, then stops once it is', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.onGet(`/dao-imports/${ID}`).replyOnce(200, draft()).onGet(`/dao-imports/${ID}`).reply(200, draft({ status: 'ready', proposal: { lots: [], facts: {}, sections: [], items: [], printedTotals: undefined } }));
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    expect(await screen.findByText(/Lecture en cours : elle prend quelques minutes/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DAO_READING_POLL_MS);
    });
    expect(await screen.findByText('Lecture terminée : aucun article lu.')).toBeTruthy();
    expect(gets()).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * DAO_READING_POLL_MS);
    });
    expect(gets()).toBe(2);
  });

  it('asks nothing while the tab is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.onGet(`/dao-imports/${ID}`).reply(200, draft());
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    await screen.findByText(/Lecture en cours : elle prend quelques minutes/);
    act(() => focusManager.setFocused(false));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * DAO_READING_POLL_MS);
    });
    expect(gets()).toBe(1);
  });

  it('says each failure by its key, never by a word from elsewhere', async () => {
    const said: Record<string, string> = {
      [DAO_IMPORT_FAILURES.tooManyPages]: `Un PDF a plus de ${DAO_IMPORT_LIMITS.pdfPages} pages : coupez-le en plusieurs fichiers, puis déposez le DAO à nouveau.`,
      [DAO_IMPORT_FAILURES.costCap]: 'La limite de lecture du jour est atteinte pour l’entreprise : relisez demain.',
      [DAO_IMPORT_FAILURES.scannedPdf]: 'Ce PDF est un scan, sans texte : il ne peut pas encore être lu. Déposez la version Word, un PDF exporté depuis Word, ou l’Excel du bordereau.',
      [DAO_IMPORT_FAILURES.unreadableDoc]: 'Ce Word n’a pas pu être lu : enregistrez-le en .docx ou en PDF, puis déposez le DAO à nouveau.',
      'overloaded_error: upstream said no': 'La lecture n’a pas abouti.',
    };
    for (const [failure, text] of Object.entries(said)) {
      api.onGet(`/dao-imports/${ID}`).reply(200, draft({ status: 'failed', failure: failure as IDaoImport['failure'] }));
      renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
      expect(await screen.findByText(text)).toBeTruthy();
      expect(document.body.textContent).not.toContain('overloaded');
      cleanup();
      api.reset();
    }
  });

  it('says a PDF cannot be read without the assistant — the Excel only — and to send the tender again with it', async () => {
    api.onGet(`/dao-imports/${ID}`).reply(200, draft({ status: 'failed', failure: DAO_IMPORT_FAILURES.aiDisabled }));
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    expect(await screen.findByText('Les PDF et les documents Word ne peuvent pas être lus pour l’instant : seul l’Excel du bordereau est lu. Déposez à nouveau le DAO avec son Excel.')).toBeTruthy();
    // Nowhere to turn it on from here: the screen never sends to the settings.
    expect(document.body.textContent).not.toContain('Paramètres');
    // Reading it again would fail the same: no « Relire », the words say what to do.
    expect(screen.queryByRole('button', { name: 'Relire' })).toBeNull();
  });

  it('reads a failed draft again — and says one no longer failed', async () => {
    api.onGet(`/dao-imports/${ID}`).reply(200, draft({ status: 'failed', failure: DAO_IMPORT_FAILURES.providerError }));
    api.onPost(`/dao-imports/${ID}/read`).replyOnce(200, draft()).onPost(`/dao-imports/${ID}/read`).reply(409, { message: 'x', errors: [{ field: 'id', code: DAO_IMPORT_ERRORS.notFailed, message: 'x' }] });
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Relire' }));
    expect(await screen.findByText(/Lecture en cours : elle prend quelques minutes/)).toBeTruthy();
    expect(api.history.post.map((call) => call.url)).toEqual([`/dao-imports/${ID}/read`]);
    cleanup();

    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Relire' }));
    expect(await screen.findByText('Ce brouillon n’est pas en échec : il n’est pas relu.')).toBeTruthy();
  });

  it('says a draft read again too often, and too many readings at once — never « pas en échec »', async () => {
    api.onGet(`/dao-imports/${ID}`).reply(200, draft({ status: 'failed', failure: DAO_IMPORT_FAILURES.providerError }));
    api
      .onPost(`/dao-imports/${ID}/read`)
      .replyOnce(409, { message: 'x', errors: [{ field: 'id', code: DAO_IMPORT_ERRORS.readAgainSpent, message: 'x' }] })
      .onPost(`/dao-imports/${ID}/read`)
      .reply(429, { message: 'x', errors: [{ field: 'file', code: 'contract.import.errors.tooMany', message: 'x' }] });
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Relire' }));
    expect(await screen.findByText(`Ce brouillon a déjà été relu ${DAO_IMPORT_LIMITS.readAgains} fois : déposez le DAO à nouveau.`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Relire' }));
    expect(await screen.findByText('Trop de lectures en peu de temps pour l’entreprise : réessayez dans une minute.')).toBeTruthy();
    expect(screen.queryByText(/pas en échec/)).toBeNull();
  });

  it('offers the exports of a read draft — and none while it is read, nor once it failed', async () => {
    api.onGet(`/dao-imports/${ID}`).reply(200, draft({ status: 'ready', proposal: { lots: [], facts: {}, sections: [], items: [], printedTotals: undefined } }));
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    expect(await screen.findByRole('button', { name: 'Bordereau (CSV)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fiche (JSON)' })).toBeTruthy();
    for (const over of [{ status: 'reading' as const }, { status: 'failed' as const, failure: DAO_IMPORT_FAILURES.providerError }]) {
      cleanup();
      api.reset();
      api.onGet(`/dao-imports/${ID}`).reply(200, draft(over));
      renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
      await screen.findByText('DAO RN7.pdf');
      expect(screen.queryByRole('button', { name: 'Bordereau (CSV)' })).toBeNull();
    }
  });

  it('offers no « Relire » to whoever may not make a worksite, and says a draft out of reach', async () => {
    state.held = new Set();
    api.onGet(`/dao-imports/${ID}`).replyOnce(200, draft({ status: 'failed', failure: DAO_IMPORT_FAILURES.providerError })).onGet(`/dao-imports/${ID}`).reply(404);
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    await screen.findByText('La lecture n’a pas abouti. Relisez dans quelques minutes.');
    expect(screen.queryByRole('button', { name: 'Relire' })).toBeNull();
    cleanup();
    renderWithProviders(<DaoImportsScreen ClientPicker={StubClientPicker} />);
    expect(await screen.findByText('Ce brouillon n’existe pas, ou ne vous est pas ouvert.')).toBeTruthy();
  });
});
