import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from './dialog';
import { LATE_CLICK_MS } from './late-click';

const onDelete = vi.fn();
const page = (panel: boolean, open = true) => (
  <>
    <button onClick={onDelete}>Supprimer</button>
    {panel && (
      <Dialog open={open} title="Nouvel ouvrier" closeLabel="Fermer" onClose={() => undefined}>
        <p>fiche</p>
      </Dialog>
    )}
  </>
);
/** A press with a mouse or a finger: the browser counts it. */
const press = () => fireEvent.click(screen.getByText('Supprimer'), { detail: 1 });

beforeEach(() => {
  vi.useFakeTimers();
  onDelete.mockClear();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('the press after a panel closed', () => {
  it.each([
    ['closed', page(true, false)],
    ['taken off the page', page(false)],
  ])('is dropped for a moment, then lands: %s', (_how, after) => {
    const view = render(page(true));
    view.rerender(after);
    press();
    vi.advanceTimersByTime(LATE_CLICK_MS - 1);
    press();
    expect(onDelete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    press();
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('lands at once from the keyboard, and on a page where nothing closed', () => {
    const view = render(page(false));
    press();
    expect(onDelete).toHaveBeenCalledOnce();
    view.rerender(page(true, false));
    view.rerender(page(true));
    press();
    expect(onDelete).toHaveBeenCalledTimes(2);

    view.rerender(page(false));
    fireEvent.click(screen.getByText('Supprimer'), { detail: 0 });
    expect(onDelete).toHaveBeenCalledTimes(3);
  });
});
