import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { manyOf, replyByPage } from '@/test/pages';
import { renderWithProviders } from '@/test/render';
import { SeeMore } from '../ui/see-more';
import { apiClient, apiFetch, type Paginated } from './http-client';
import { useListPages } from './list-pages';
import { readEveryPage } from './read-every-page';

interface Row {
  id: string;
  name: string;
}
const row = (n: number): Row => ({ id: `r-${n}`, name: `Fiche ${n}` });

function List() {
  const [search, setSearch] = useState('');
  const list = useListPages<Row>(['rows', { search }], (page) =>
    apiFetch<Paginated<Row>>(`/rows?search=${search}${page ? `&page=${page}` : ''}`),
  );
  return (
    <>
      <button onClick={() => setSearch('pelle')}>chercher</button>
      {list.isError && <p>liste illisible</p>}
      <ul>{list.items?.map((item) => <li key={item.id}>{item.name}</li>)}</ul>
      <SeeMore list={list} />
    </>
  );
}

let mock: MockAdapter;
let rows: Row[];

beforeEach(() => {
  rows = manyOf(43, row);
  mock = new MockAdapter(apiClient);
});
afterEach(() => {
  mock.restore();
  cleanup();
});

const shown = () => screen.queryAllByRole('listitem').map((item) => item.textContent);
const seeMore = () => screen.getByRole('button', { name: 'Voir plus' });

describe('a list read page after page', () => {
  it('says how many are shown, and opens the rest one page at a time', async () => {
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);

    expect(await screen.findByText('20 sur 43')).toBeTruthy();
    fireEvent.click(seeMore());
    expect(await screen.findByText('40 sur 43')).toBeTruthy();
    fireEvent.click(seeMore());
    expect(await screen.findByText('43 sur 43')).toBeTruthy();
    expect(shown()).toEqual(rows.map((item) => item.name));
    expect(screen.queryByRole('button', { name: 'Voir plus' })).toBeNull();
  });

  it('says nothing when one page holds everything', async () => {
    rows = manyOf(20, row);
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);

    await screen.findByText('Fiche 20');
    expect(screen.queryByText('20 sur 20')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Voir plus' })).toBeNull();
  });

  it('keeps the search on the next page', async () => {
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);
    await screen.findByText('20 sur 43');
    fireEvent.click(screen.getByText('chercher'));
    await waitFor(() => expect(mock.history.get.at(-1)?.url).toBe('/rows?search=pelle'));
    await waitFor(() => expect((seeMore() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(seeMore());

    await screen.findByText('40 sur 43');
    expect(mock.history.get.at(-1)?.url).toBe('/rows?search=pelle&page=2');
  });

  it('keeps the rows before while a new search comes, and opens no more of them', async () => {
    let answer = (): void => undefined;
    mock.onGet('/rows?search=pelle').reply(() => new Promise((resolve) => (answer = () => resolve([200, { items: [row(7)], total: 1, page: 1, limit: 20 }]))));
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);
    await screen.findByText('20 sur 43');
    fireEvent.click(screen.getByText('chercher'));

    await waitFor(() => expect((seeMore() as HTMLButtonElement).disabled).toBe(true));
    expect(shown()).toHaveLength(20);
    await waitFor(() => expect(mock.history.get).toHaveLength(2));
    answer();
    await waitFor(() => expect(shown()).toEqual(['Fiche 7']));
  });

  it('ends on an empty page, whatever the total says', async () => {
    mock.onGet(/page=2/).reply(200, { items: [], total: 43, page: 2, limit: 20 });
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);
    await screen.findByText('20 sur 43');
    fireEvent.click(seeMore());

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Voir plus' })).toBeNull());
    expect(screen.getByText('20 sur 43')).toBeTruthy();
  });

  it('reads again every page opened after a write', async () => {
    replyByPage(mock, '/rows', () => rows);
    const { queryClient } = renderWithProviders(<List />);
    await screen.findByText('20 sur 43');
    fireEvent.click(seeMore());
    await screen.findByText('40 sur 43');

    rows = [...rows.slice(0, 29), { id: 'r-30', name: 'Fiche corrigée' }, ...rows.slice(30), row(44)];
    await queryClient.invalidateQueries({ queryKey: ['rows'] });

    expect(await screen.findByText('Fiche corrigée')).toBeTruthy();
    expect(screen.getByText('40 sur 44')).toBeTruthy();
  });

  it('shows once a row pushed onto the next page', async () => {
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);
    await screen.findByText('20 sur 43');
    rows = [{ id: 'new', name: 'Nouvelle' }, ...rows];
    fireEvent.click(seeMore());

    expect(await screen.findByText('39 sur 44')).toBeTruthy();
    expect(shown().filter((name) => name === 'Fiche 20')).toHaveLength(1);
  });

  it('keeps the rows when the next page fails, says so, and tries again', async () => {
    let fails = true;
    mock.onGet(/page=2/).reply(() => (fails ? [500, {}] : [200, { items: rows.slice(20, 40), total: 43, page: 2, limit: 20 }]));
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);
    await screen.findByText('20 sur 43');
    fireEvent.click(seeMore());

    expect(await screen.findByText(/La suite de la liste n’a pas pu être chargée/)).toBeTruthy();
    expect(screen.queryByText('liste illisible')).toBeNull();
    expect(shown()).toHaveLength(20);

    fails = false;
    fireEvent.click(seeMore());
    expect(await screen.findByText('40 sur 43')).toBeTruthy();
    expect(screen.queryByText(/La suite de la liste/)).toBeNull();
  });

  it('keeps the keyboard in the list once the button is gone', async () => {
    rows = manyOf(21, row);
    replyByPage(mock, '/rows', () => rows);
    renderWithProviders(<List />);
    await screen.findByText('20 sur 21');
    seeMore().focus();
    fireEvent.click(seeMore());

    expect(document.activeElement).toBe(await screen.findByText('21 sur 21'));
  });
});

describe('readEveryPage', () => {
  it('reads to the last row, a hundred at a time', async () => {
    const all = manyOf(230, row);
    const asked: number[] = [];
    const read = await readEveryPage(async (page, limit) => {
      asked.push(limit);
      return { items: all.slice((page - 1) * limit, page * limit), total: all.length, page, limit };
    });
    expect(read.items).toEqual(all);
    expect(asked).toEqual([100, 100, 100]);
  });

  it('stops on an empty page, whatever the total says', async () => {
    const read = await readEveryPage<Row>(async (page) => ({ items: page === 1 ? [row(1)] : [], total: 5, page, limit: 100 }));
    expect(read.items).toHaveLength(1);
  });
});
