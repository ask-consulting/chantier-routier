import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ACTIVITY_FEED_READY } from '@/features/activity';
import { AddSheetProvider, useAddSheet } from './add-sheet';
import { AppHeader } from './app-header';
import { shownNav } from './nav';
import FeedRoute from './feed/page';
import NotificationsRoute from './notifications/page';
import PostRoute from './posts/[id]/page';
import PublishRoute from './publish/page';

vi.mock('@/features/auth', async (original) => ({
  ...(await original<typeof import('@/features/auth')>()),
  useSession: () => ({ user: { id: 'u1', email: 'chef@example.test' } }),
  // The language kept on the account: not what this file looks at.
  useSaveLocale: () => () => undefined,
}));
vi.mock('@/features/my-worksites', () => ({ WorksiteSwitcher: () => <span>Chantier courant</span> }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

/** next/navigation's notFound throws its own error: the route answers 404. */
const NOT_FOUND = /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/;

describe('the real activity feed open: nothing invented is shown (docs/26)', () => {
  it('is open in the code shipped', () => {
    expect(ACTIVITY_FEED_READY).toBe(true);
  });

  it('leaves the demo’s sections out of the navigation — the worksite’s own stay', () => {
    const hrefs = shownNav().map(({ href }) => href);
    expect(hrefs).not.toContain('/feed');
    expect(hrefs).not.toContain('/notifications');
    expect(hrefs).toEqual(expect.arrayContaining(['/', '/planning', '/team', '/journal']));
  });

  it('shows no bell: the notifications are a demo with no API', () => {
    renderWithProviders(<AppHeader />);
    expect(screen.getByText('Chantier courant')).toBeTruthy();
    expect(document.querySelector('a[href="/notifications"]')).toBeNull();
  });

  it('offers no « Photo du chantier » to publish to the demo feed — the actions with an API stay', () => {
    function Opener() {
      const { open } = useAddSheet();
      return (
        <button type="button" onClick={open}>
          Ouvrir
        </button>
      );
    }
    renderWithProviders(
      <AddSheetProvider>
        <Opener />
      </AddSheetProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir' }));
    expect(screen.queryByText('Photo du chantier')).toBeNull();
    expect(screen.getByText("Pointer l'équipe")).toBeTruthy();
  });

  it('answers 404 on the demo’s routes: the feed, a post, « Publier », the notifications', async () => {
    expect(() => FeedRoute()).toThrow(NOT_FOUND);
    expect(() => PublishRoute()).toThrow(NOT_FOUND);
    expect(() => NotificationsRoute()).toThrow(NOT_FOUND);
    await expect(PostRoute({ params: Promise.resolve({ id: 'p1' }) })).rejects.toThrow(NOT_FOUND);
  });
});
