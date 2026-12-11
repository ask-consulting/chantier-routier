import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { exportFileName } from '../model/exports';
import { DaoExports } from './dao-exports';

const ID = '3f2a9c71-1111-4111-8111-111111111111';
let api: MockAdapter;
let saved: { href: string; download: string }[];
let revoked: string[];
/** What was let go once the click's own turn ended — before any timer. */
let revokedAfterClick: string[] | null;

beforeEach(() => {
  api = new MockAdapter(apiClient);
  saved = [];
  revoked = [];
  revokedAfterClick = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:made');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ href: this.href, download: this.download });
    queueMicrotask(() => void (revokedAfterClick = [...revoked]));
  });
});
afterEach(() => {
  api.restore();
  vi.restoreAllMocks();
  cleanup();
});

describe('the exports of a read draft (docs/29)', () => {
  it('names the file here, never from the answer: the export’s name and the draft’s first eight characters', () => {
    expect(exportFileName(ID, 'bordereau.csv')).toBe('bordereau-3f2a9c71.csv');
    expect(exportFileName(ID, 'resume.json')).toBe('resume-3f2a9c71.json');
  });

  it.each([
    ['Bordereau (CSV)', 'bordereau.csv', 'bordereau-3f2a9c71.csv'],
    ['Fiche (JSON)', 'resume.json', 'resume-3f2a9c71.json'],
  ])('« %s »: asked with the session, saved as a blob under its own name — the address let go one tick after the click', async (label, which, name) => {
    api.onGet(`/dao-imports/${ID}/exports/${which}`).reply(200, new Blob(['x']), { 'content-disposition': 'attachment; filename="Offre RN7.pdf"' });
    renderWithProviders(<DaoExports draftId={ID} />);
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => expect(saved).toEqual([{ href: 'blob:made', download: name }]));
    expect(revokedAfterClick).toEqual([]);
    await waitFor(() => expect(revoked).toEqual(['blob:made']));
    expect(api.history.get[0]!.responseType).toBe('blob');
  });

  it.each([
    [409, 'La lecture n’est pas terminée : l’export viendra après.'],
    [404, 'Ce DAO n’est plus là, ou vous n’y avez plus accès.'],
    [422, 'Une ligne du bordereau a une quantité ou un montant qui ne s’écrit pas : corrigez-la dans la proposition, puis exportez.'],
    [500, 'L’export n’a pas pu être fait. Réessayez.'],
  ])('a %i: said, nothing saved', async (status, said) => {
    api.onGet(`/dao-imports/${ID}/exports/bordereau.csv`).reply(status, new Blob(['{}']));
    renderWithProviders(<DaoExports draftId={ID} />);
    fireEvent.click(screen.getByRole('button', { name: 'Bordereau (CSV)' }));
    expect(await screen.findByText(said)).toBeTruthy();
    expect(saved).toEqual([]);
  });

  it('offers what was read only — never an original file', () => {
    renderWithProviders(<DaoExports draftId={ID} />);
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Bordereau (CSV)', 'Fiche (JSON)']);
    expect(screen.queryByText(/\.pdf|\.docx|\.xlsx/i)).toBeNull();
  });

  it('selects no text on a double click — a tester’s remark', () => {
    renderWithProviders(<DaoExports draftId={ID} />);
    for (const button of screen.getAllByRole('button')) {
      expect(button.className).toContain('select-none');
    }
  });
});
