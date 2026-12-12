import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnswerAlert } from './answer-alert';

// jsdom has no layout: where the page goes is told by the call alone.
const shown = vi.fn();
beforeEach(() => {
  shown.mockReset();
  Element.prototype.scrollIntoView = shown;
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function Form() {
  const [failure, setFailure] = useState<{ key: string } | null>(null);
  const [typed, setTyped] = useState('');
  return (
    <>
      {failure && <AnswerAlert tone="danger" answer={failure}>Refusé</AnswerAlert>}
      <input aria-label="nom" value={typed} onChange={(event) => setTyped(event.target.value)} />
      <button onClick={() => setFailure({ key: 'same' })}>Envoyer</button>
    </>
  );
}

describe('an answer brought on screen', () => {
  it('takes the focus and the page to it at each press, the same words too — and never while one types', () => {
    render(<Form />);
    const send = screen.getByRole('button');
    for (let press = 1; press <= 2; press += 1) {
      send.focus();
      fireEvent.click(send);
      expect(document.activeElement?.textContent).toBe('Refusé');
      expect(shown).toHaveBeenCalledTimes(press);
    }
    const field = screen.getByLabelText('nom');
    field.focus();
    fireEvent.change(field, { target: { value: 'Essai' } });
    expect(document.activeElement).toBe(field);
    expect(shown).toHaveBeenCalledTimes(2);
  });
});
