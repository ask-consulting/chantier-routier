import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { PostPage } from './post-page';
import { PublishPage } from './publish-page';

vi.mock('@/features/auth', () => ({
  useSession: () => ({ user: { firstName: 'Karim', lastName: 'Ben Salah' } }),
}));

afterEach(cleanup);

describe('PostPage', () => {
  it('shows the post and its conversation, replies included', () => {
    renderWithProviders(<PostPage postId="p3" />);
    expect(screen.getByText('Pose des bordures : 3 jours de retard')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '5 commentaires' })).toBeTruthy();
    expect(screen.getByText('Voilà le bon de commande signé.')).toBeTruthy();
    expect(screen.getByText('Photo : Bon de commande')).toBeTruthy();
  });

  it('adds what the reader writes at the end, and empties the box', () => {
    renderWithProviders(<PostPage postId="p1" />);
    const box = screen.getByRole('textbox', { name: 'Écrire un commentaire…' });
    const send = screen.getByRole('button', { name: 'Envoyer' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);

    fireEvent.change(box, { target: { value: '  Bravo l’équipe  ' } });
    fireEvent.click(send);

    expect(screen.getByText('Bravo l’équipe')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '4 commentaires' })).toBeTruthy();
    expect((box as HTMLInputElement).value).toBe('');
  });

  it('ignores a comment made only of spaces', () => {
    renderWithProviders(<PostPage postId="p1" />);
    const box = screen.getByRole('textbox', { name: 'Écrire un commentaire…' });
    fireEvent.change(box, { target: { value: '   ' } });
    fireEvent.submit(box.closest('form')!);
    expect(screen.getByRole('heading', { name: '3 commentaires' })).toBeTruthy();
  });

  it('can be liked from its own page', () => {
    renderWithProviders(<PostPage postId="p1" />);
    fireEvent.click(screen.getByRole('button', { name: "J'aime" }));
    expect(screen.getByText("13 J'aime")).toBeTruthy();
  });

  it('says so when the post does not exist', () => {
    renderWithProviders(<PostPage postId="nope" />);
    expect(screen.getByText("Cette publication n'existe pas.")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Retour au fil' }).getAttribute('href')).toBe('/feed');
  });
});

describe('PublishPage', () => {
  beforeEach(() => {
    let next = 0;
    URL.createObjectURL = vi.fn(() => `blob:photo-${next++}`);
    URL.revokeObjectURL = vi.fn();
  });

  function pickPhotos(...names: string[]) {
    const input = screen.getByLabelText('Ajouter', { selector: 'input' });
    fireEvent.change(input, {
      target: { files: names.map((name) => new File(['x'], name, { type: 'image/jpeg' })) },
    });
  }

  it('refuses an empty post, with the reason', () => {
    renderWithProviders(<PublishPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Publier' }));
    expect(screen.getByRole('alert').textContent).toBe('Écrivez quelque chose ou ajoutez une photo.');
  });

  it('publishes words on the chosen worksite, and offers to go back', () => {
    renderWithProviders(<PublishPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Villa Ben Amor' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Texte de la publication' }), {
      target: { value: 'Peinture commencée' },
    });
    fireEvent.click(screen.getByRole('button', { name: '70 %' }));
    fireEvent.click(screen.getByRole('button', { name: 'Publier' }));

    expect(screen.getAllByRole('status').map((region) => region.textContent).join(' ')).toContain('Publié sur Villa Ben Amor.');
    expect(screen.getByRole('link', { name: 'Retour au fil' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Publier autre chose' }));
    expect(screen.getByRole('textbox', { name: 'Texte de la publication' })).toBeTruthy();
  });

  it('shows the photos picked, lets one be removed, and counts them', () => {
    renderWithProviders(<PublishPage />);
    pickPhotos('pk12.jpg', 'pk13.jpg');
    expect(screen.getByRole('img', { name: 'pk12.jpg' }).getAttribute('src')).toBe('blob:photo-0');

    fireEvent.click(screen.getByRole('button', { name: 'Retirer pk12.jpg' }));
    expect(screen.queryByRole('img', { name: 'pk12.jpg' })).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-0');

    fireEvent.click(screen.getByRole('button', { name: 'Publier' }));
    expect(screen.getAllByRole('status').map((region) => region.textContent).join(' ')).toContain('avec 1 photo');
  });

  it('a second tap on a progress step clears it', () => {
    renderWithProviders(<PublishPage />);
    const step = screen.getByRole('button', { name: 'Fini' });
    fireEvent.click(step);
    expect(step.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('100 %')).toBeTruthy();
    fireEvent.click(step);
    expect(within(step.closest('fieldset')!).getByText('Non renseigné')).toBeTruthy();
  });
});
