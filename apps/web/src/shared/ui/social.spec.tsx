import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Avatar, initialsOf, toneFor } from './avatar';
import { Cover } from './cover';
import { BottomTabBar, isCurrentPath } from './bottom-tab-bar';
import { Dialog } from './dialog';

/**
 * The pieces the « réseau social » interface added to the kit: the avatar, the
 * phone's tab bar, and the dialog as a bottom sheet.
 */

const pathname = vi.hoisted(() => ({ current: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

function Icon(props: { className?: string }) {
  return <svg data-testid="icon" {...props} />;
}

beforeEach(() => {
  pathname.current = '/';
});
afterEach(cleanup);

describe('initialsOf', () => {
  it('takes the first letter of the first two words, capitalised', () => {
    expect(initialsOf('Karim Ben Salah')).toBe('KB');
    expect(initialsOf('  sami   gharbi ')).toBe('SG');
  });

  it('gives one letter for one word, and nothing for nothing', () => {
    expect(initialsOf('Chantia')).toBe('C');
    expect(initialsOf('')).toBe('');
    expect(initialsOf('   ')).toBe('');
  });

  it('works on Arabic names', () => {
    expect(initialsOf('كريم بن صالح')).toBe('كب');
  });
});

describe('Avatar', () => {
  it('is an image named after the person, showing their initials', () => {
    render(<Avatar name="Karim Ben Salah" />);
    const avatar = screen.getByRole('img', { name: 'Karim Ben Salah' });
    expect(avatar.textContent).toBe('KB');
  });

  it('shows a label in place of the initials when given one', () => {
    render(<Avatar name="Route RR 117" label="RR" />);
    expect(screen.getByRole('img', { name: 'Route RR 117' }).textContent).toBe('RR');
  });

  it('is hidden from screen readers when decorative — the name is already written beside it', () => {
    render(<Avatar name="Karim Ben Salah" decorative />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('isCurrentPath', () => {
  it('matches the page and the pages under it', () => {
    expect(isCurrentPath('/team', '/team')).toBe(true);
    expect(isCurrentPath('/my-worksites/42', '/my-worksites')).toBe(true);
    expect(isCurrentPath('/teams', '/team')).toBe(false);
  });

  it('never lets `/` swallow every other page', () => {
    expect(isCurrentPath('/', '/')).toBe(true);
    expect(isCurrentPath('/team', '/')).toBe(false);
  });
});

describe('BottomTabBar', () => {
  const items = [
    { href: '/', label: 'Accueil', icon: Icon },
    { href: '/my-worksites', label: 'Chantiers', icon: Icon },
    { href: '/team', label: 'Équipe', icon: Icon },
    { href: '/menu', label: 'Menu', icon: Icon },
  ];

  it('marks the current page, and only it', () => {
    pathname.current = '/my-worksites/42';
    render(<BottomTabBar label="Navigation" items={items} />);
    const nav = screen.getByRole('navigation', { name: 'Navigation' });
    expect(within(nav).getByRole('link', { name: 'Chantiers' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('link', { name: 'Accueil' }).hasAttribute('aria-current')).toBe(false);
  });

  it('puts the action in the middle, between the two halves', () => {
    const onAdd = vi.fn();
    render(
      <BottomTabBar
        label="Navigation"
        items={items}
        action={
          <button type="button" onClick={onAdd}>
            Ajouter
          </button>
        }
      />,
    );
    const order = Array.from(
      screen.getByRole('navigation').querySelectorAll('a, button'),
      (node) => node.textContent,
    );
    expect(order).toEqual(['Accueil', 'Chantiers', 'Ajouter', 'Équipe', 'Menu']);
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(onAdd).toHaveBeenCalledOnce();
  });
});

describe('Dialog as a bottom sheet', () => {
  it('opens with its title and content, and closes from its button', () => {
    // jsdom has no `showModal`: give it the minimum the component calls.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    const onClose = vi.fn();
    render(
      <Dialog open title="Ajouter" closeLabel="Fermer" placement="bottom" onClose={onClose}>
        <p>Pointer l&apos;équipe</p>
      </Dialog>,
    );
    expect(screen.getByText("Pointer l'équipe")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fermer', hidden: true }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('toneFor', () => {
  it('gives the same tone to the same name, every time', () => {
    expect(toneFor('worksite-42')).toBe(toneFor('worksite-42'));
  });

  it('spreads names over several tones, and never red', () => {
    const tones = new Set(Array.from({ length: 40 }, (_, i) => toneFor(`chantier-${i}`)));
    expect(tones.size).toBeGreaterThan(1);
    expect(tones.has('danger')).toBe(false);
  });
});

describe('Cover', () => {
  it('holds what is laid on it', () => {
    render(
      <Cover tone="success">
        <button type="button">Mes chantiers</button>
      </Cover>,
    );
    expect(screen.getByRole('button', { name: 'Mes chantiers' })).toBeTruthy();
  });
});
