import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { FeedPage } from './feed-page';

vi.mock('@/features/auth', () => ({
  useSession: () => ({ user: { firstName: 'Karim', lastName: 'Ben Salah' } }),
}));

afterEach(cleanup);

function feed() {
  return screen.getByRole('region', { name: "Fil d'activité" });
}

function posts() {
  return within(feed()).queryAllByRole('article');
}

describe('FeedPage', () => {
  it('says the posts are an example, not real data', () => {
    renderWithProviders(<FeedPage />);
    expect(screen.getByText(/Exemple : ces publications sont fictives/)).toBeTruthy();
  });

  it('shows every kind of post: a photo, a roll call, an alert, a delivery', () => {
    renderWithProviders(<FeedPage />);
    expect(screen.getByText('Photo : Couche de base, PK 12')).toBeTruthy();
    expect(screen.getByText('14 / 16')).toBeTruthy();
    expect(screen.getByText('Pose des bordures : 3 jours de retard')).toBeTruthy();
    expect(screen.getByText('Gravier 0/31,5 : 120 t reçues sur 200 t prévues')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Gravier 0/31,5' }).getAttribute('aria-valuenow')).toBe('60');
  });

  it('narrows the feed to a worksite from its bubble, and widens it back', () => {
    renderWithProviders(<FeedPage />);
    const all = posts().length;
    const bubbles = screen.getByRole('list', { name: 'Mes chantiers' });

    fireEvent.click(within(bubbles).getByRole('button', { name: /Villa Ben Amor/ }));
    expect(posts()).toHaveLength(1);
    expect(within(bubbles).getByRole('button', { name: /Villa Ben Amor/ }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /Voir tous les chantiers/ }));
    expect(posts()).toHaveLength(all);
  });

  it('a second tap on the same bubble also widens it back', () => {
    renderWithProviders(<FeedPage />);
    const all = posts().length;
    const villa = () => within(screen.getByRole('list', { name: 'Mes chantiers' })).getByRole('button', { name: /Villa/ });
    fireEvent.click(villa());
    fireEvent.click(villa());
    expect(posts()).toHaveLength(all);
  });

  it("narrows to a post's worksite from the name in its header", () => {
    renderWithProviders(<FeedPage />);
    const alert = posts().find((post) => within(post).queryByText(/Pose des bordures/))!;
    fireEvent.click(within(alert).getByRole('button', { name: 'Lotissement Les Oliviers' }));
    expect(posts()).toHaveLength(1);
  });

  it('says so when a worksite has nothing posted', () => {
    renderWithProviders(<FeedPage />);
    fireEvent.click(within(screen.getByRole('list', { name: 'Mes chantiers' })).getByRole('button', { name: /Pont/ }));
    expect(screen.getByText("Rien de publié sur ce chantier pour l'instant.")).toBeTruthy();
  });

  it('counts the reader’s like, and takes it back', () => {
    renderWithProviders(<FeedPage />);
    const first = posts()[0]!;
    const like = within(first).getByRole('button', { name: "J'aime" });
    expect(within(first).getByText("12 J'aime")).toBeTruthy();

    fireEvent.click(like);
    expect(like.getAttribute('aria-pressed')).toBe('true');
    expect(within(first).getByText("13 J'aime")).toBeTruthy();

    fireEvent.click(like);
    expect(within(first).getByText("12 J'aime")).toBeTruthy();
  });

  it('opens the « add » sheet from the composer and from its three shortcuts', () => {
    const onCompose = vi.fn();
    renderWithProviders(<FeedPage onCompose={onCompose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Quoi de neuf sur le chantier ?' }));
    fireEvent.click(screen.getByRole('button', { name: 'Photo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pointage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dépense' }));
    expect(onCompose).toHaveBeenCalledTimes(4);
  });

  it('lists what is waiting for the reader, and how far each worksite has come', () => {
    renderWithProviders(<FeedPage />);
    const aside = screen.getByRole('complementary', { name: "En un coup d'œil" });
    expect(within(aside).getByText('À faire aujourd’hui'.replace('’', "'"))).toBeTruthy();
    expect(within(aside).getByRole('button', { name: 'Valider' })).toBeTruthy();
    expect(within(aside).getByText('En retard')).toBeTruthy();
    expect(within(aside).getByText('62 %')).toBeTruthy();
  });
});
