import { fireEvent, render, screen } from '@testing-library/react-native';
import { router, picked, resetMocks } from '@/test/mocks';
import { validateDraft } from '../model/feed';
import { FeedScreen } from './feed-screen';
import { PostScreen } from './post-screen';
import { PublishScreen } from './publish-screen';

beforeEach(resetMocks);

describe('validateDraft', () => {
  const base = { worksiteId: 'rr117', text: '', photoCount: 0 };

  it('asks for a worksite, then for words or a photo', async () => {
    expect(validateDraft({ ...base, worksiteId: null, text: 'x' })).toBe('worksite');
    expect(validateDraft({ ...base, text: '   ' })).toBe('empty');
    expect(validateDraft({ ...base, text: 'Coulage fini' })).toBeNull();
    expect(validateDraft({ ...base, photoCount: 1 })).toBeNull();
  });
});

describe('FeedScreen', () => {
  it('says the posts are an example, and shows every kind', async () => {
    await render(<FeedScreen />);
    expect(screen.getByText('Aperçu — données fictives')).toBeTruthy();
    expect(screen.getByText(/Ces publications sont fictives/)).toBeTruthy();
    expect(screen.getByText('Photo : Couche de base, PK 12')).toBeTruthy();
    expect(screen.getByText('14 / 16')).toBeTruthy();
    expect(screen.getByText('Pose des bordures : 3 jours de retard')).toBeTruthy();
    expect(screen.getByText(/120 t reçues sur 200 t prévues/)).toBeTruthy();
  });

  it('narrows the feed from a bubble, and widens it back from the chip', async () => {
    await render(<FeedScreen />);
    await fireEvent.press(screen.getByLabelText('Villa Ben Amor'));
    expect(screen.queryByText('Photo : Couche de base, PK 12')).toBeNull();
    expect(screen.getByText('Photo : Façade nord')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Voir tous les chantiers'));
    expect(screen.getByText('Photo : Couche de base, PK 12')).toBeTruthy();
  });

  it('narrows from the worksite named on a post, and a second tap on the bubble widens', async () => {
    await render(<FeedScreen />);
    await fireEvent.press(screen.getByText('Lotissement Les Oliviers'));
    expect(screen.queryByText('Photo : Façade nord')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Lotissement Les Oliviers'));
    expect(screen.getByText('Photo : Façade nord')).toBeTruthy();
  });

  it("counts the reader's like, and takes it back", async () => {
    await render(<FeedScreen />);
    const like = screen.getAllByText("J'aime")[0]!;
    await fireEvent.press(like);
    expect(screen.getByText("13 J'aime")).toBeTruthy();
    await fireEvent.press(like);
    expect(screen.getByText("12 J'aime")).toBeTruthy();
  });

  it('opens the conversation, the sheet and each shortcut', async () => {
    await render(<FeedScreen />);
    await fireEvent.press(screen.getAllByText('Commenter')[0]!);
    await fireEvent.press(screen.getByText('Quoi de neuf sur le chantier ?'));
    await fireEvent.press(screen.getByText('Photo'));
    await fireEvent.press(screen.getByText('Pointage'));
    await fireEvent.press(screen.getByText('Dépense'));
    expect(router.push.mock.calls.map(([href]) => href)).toEqual([
      '/posts/p1',
      '/compose',
      '/publish',
      '/team',
      '/expense',
    ]);
  });
});

describe('PostScreen', () => {
  it('shows the conversation, replies and photos included', async () => {
    await render(<PostScreen id="p3" />);
    // On the card and as the heading of the conversation.
    expect(screen.getAllByText('5 commentaires')).toHaveLength(2);
    expect(screen.getByText('Voilà le bon de commande signé.')).toBeTruthy();
    expect(screen.getByText('Photo : Bon de commande')).toBeTruthy();
    expect(screen.queryByText('Commenter')).toBeNull();
  });

  it('adds what is written, and ignores blank space', async () => {
    await render(<PostScreen id="p4" />);
    const box = screen.getByLabelText('Écrire un commentaire');
    await fireEvent.changeText(box, '   ');
    await fireEvent(box, 'submitEditing');
    // On the card and as the heading of the conversation.
    expect(screen.getAllByText('1 commentaire')).toHaveLength(2);

    await fireEvent.changeText(box, ' Merci à tous ');
    await fireEvent.press(screen.getByLabelText('Envoyer'));
    expect(screen.getByText('Merci à tous')).toBeTruthy();
    // On the card and as the heading of the conversation.
    expect(screen.getAllByText('2 commentaires')).toHaveLength(2);
  });

  it('can be liked', async () => {
    await render(<PostScreen id="p1" />);
    await fireEvent.press(screen.getByText("J'aime"));
    expect(screen.getByText("13 J'aime")).toBeTruthy();
  });

  it('says so when the post does not exist', async () => {
    await render(<PostScreen id="nope" />);
    expect(screen.getByText("Cette publication n'existe pas.")).toBeTruthy();
  });
});

describe('PublishScreen', () => {
  it('refuses an empty post, with the reason', async () => {
    await render(<PublishScreen />);
    await fireEvent.press(screen.getByText('Publier'));
    expect(screen.getByText('Écrivez quelque chose ou ajoutez une photo.')).toBeTruthy();
  });

  it('publishes words on the chosen worksite, then goes back', async () => {
    await render(<PublishScreen />);
    await fireEvent.press(screen.getByText('Villa Ben Amor'));
    await fireEvent.changeText(screen.getByLabelText('Texte de la publication'), 'Peinture commencée');
    await fireEvent.press(screen.getByText('70 %'));
    expect(screen.getAllByText('70 %')).toHaveLength(2);
    await fireEvent.press(screen.getByText('Publier'));
    expect(screen.getByText('Publié sur Villa Ben Amor.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retour'));
    expect(router.back).toHaveBeenCalled();
  });

  it('takes photos, shows them, lets one go, and counts the rest', async () => {
    picked.photos = [
      { uri: 'file:///pk12.jpg', name: 'pk12.jpg' },
      { uri: 'file:///pk13.jpg', name: 'pk13.jpg' },
    ];
    await render(<PublishScreen />);
    await fireEvent.press(screen.getByText('Prendre'));
    expect(screen.getByLabelText('pk12.jpg')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Retirer pk12.jpg'));
    expect(screen.queryByLabelText('pk12.jpg')).toBeNull();

    picked.photos = [];
    await fireEvent.press(screen.getByText('Galerie'));
    await fireEvent.press(screen.getByText('Publier'));
    expect(screen.getByText('Publié sur Route RR 117, avec 1 photo.')).toBeTruthy();
  });

  it('a second tap on a progress step clears it', async () => {
    await render(<PublishScreen />);
    await fireEvent.press(screen.getByText('Fini'));
    expect(screen.getByText('100 %')).toBeTruthy();
    await fireEvent.press(screen.getByText('Fini'));
    expect(screen.getByText('Non renseigné')).toBeTruthy();
  });
});
