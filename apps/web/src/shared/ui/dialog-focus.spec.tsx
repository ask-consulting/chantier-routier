import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Dialog } from './dialog';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

/** A form mounted for the line being edited only, as the lists do. */
function List() {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <input aria-label="chercher" />
      <button onClick={() => setEditing(true)}>Modifier</button>
      {editing && (
        <Dialog open title="Fiche" closeLabel="Fermer" onClose={() => setEditing(false)}>
          <input aria-label="nom" />
          <button onClick={() => setEditing(false)}>Enregistrer</button>
          <button
            onClick={() => {
              setEditing(false);
              screen.getByLabelText('chercher').focus();
            }}
          >
            Chercher
          </button>
        </Dialog>
      )}
    </>
  );
}

describe('a dialog taken off the page while open', () => {
  const open = () => {
    render(<List />);
    const edit = screen.getByRole('button', { name: 'Modifier' });
    edit.focus();
    fireEvent.click(edit);
    screen.getByLabelText('nom').focus();
    return edit;
  };

  it('gives the focus back to what opened it', () => {
    const edit = open();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(document.activeElement).toBe(edit);
  });

  it('never takes it from where it went since', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Chercher' }));
    expect(document.activeElement).toBe(screen.getByLabelText('chercher'));
  });
});
