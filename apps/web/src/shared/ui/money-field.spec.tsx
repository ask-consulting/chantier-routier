import { useState } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ar from '../../../messages/ar.json';
import { typedAmount } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { MoneyField } from './money-field';

const typed = vi.fn();

function Form({ signed, live, error, disabled, start = '' }: { signed?: boolean; live?: boolean; error?: string; disabled?: boolean; start?: string }) {
  const [value, setValue] = useState(start);
  return (
    <MoneyField
      label="Montant"
      hint="Par exemple 350"
      signed={signed}
      live={live}
      error={error}
      disabled={disabled}
      value={value}
      onValue={(next) => {
        typed(next);
        setValue(next);
      }}
    />
  );
}

const field = () => screen.getByLabelText('Montant') as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
/** The text as seen: no isolates, plain spaces. */
const seen = (text: string | null) => (text ?? '').replace(/[\u2066-\u2069]/g, '').replace(/[\u202f\u00a0]/g, ' ');
const choices = () => screen.queryAllByRole('button').map((button) => seen(button.textContent));

describe('MoneyField', () => {
  beforeEach(() => typed.mockReset());
  afterEach(cleanup);

  it('says in words what it read, in place of the hint — and the hint while there is nothing to say', () => {
    renderWithProviders(<Form />);
    expect(screen.getByText('Par exemple 350')).toBeTruthy();
    type('12,500');
    expect(seen(document.body.textContent)).toContain('Compris : 12 dinars 500 millimes');
    expect(screen.queryByText('Par exemple 350')).toBeNull();
    type('12,');
    expect(screen.getByText('Par exemple 350')).toBeTruthy();
    expect(choices()).toEqual([]);
  });

  it.each([
    [0, '10 dinars', '10', 10_000],
    [1, '10 000 dinars', '10 000', 10_000_000],
  ])('« 10.000 »: both readings offered; the one pressed is written without a doubt left, the keyboard back in the field', (at, words, written, minor) => {
    renderWithProviders(<Form />);
    type('10.000');
    expect(choices()).toEqual(['10 dinars', '10 000 dinars']);
    expect(screen.getAllByRole('status').map((one) => one.textContent)).toContain('Quel montant voulez-vous dire ?');
    expect(typedAmount('10.000')).toBeNull();

    const button = screen.getAllByRole('button')[at]!;
    expect(seen(button.textContent)).toBe(words);
    fireEvent.click(button);
    expect(seen(field().value)).toBe(written);
    expect(typedAmount(field().value)).toBe(minor);
    expect(choices()).toEqual([]);
    expect(document.activeElement).toBe(field());
  });

  it('sent without choosing: the form’s error says to choose, not that it was not understood', () => {
    renderWithProviders(<Form error="Montant non compris." start="10.000" />);
    expect(screen.getByText('Touchez le montant que vous voulez dire.')).toBeTruthy();
    expect(screen.queryByText('Montant non compris.')).toBeNull();
    expect(field().getAttribute('aria-invalid')).toBe('true');
    type('dix');
    expect(screen.getByText('Montant non compris.')).toBeTruthy();
  });

  it('takes a minus only where one is expected, and asks of it the same', () => {
    const { unmount } = renderWithProviders(<Form start="-60,5" />);
    expect(screen.queryByText(/Compris/)).toBeNull();
    unmount();
    renderWithProviders(<Form signed start="-60,5" />);
    expect(seen(document.body.textContent)).toContain('Compris : moins 60 dinars 500 millimes');
    type('-10.000');
    expect(choices()).toEqual(['moins 10 dinars', 'moins 10 000 dinars']);
  });

  it('live — the form’s button closed until it is read: says at once what it cannot read, and never reddens its own question', () => {
    renderWithProviders(<Form live error="Obligatoire." start="dix" />);
    expect(screen.getByText(/Montant non compris/)).toBeTruthy();
    expect(screen.queryByText('Obligatoire.')).toBeNull();
    type('99999999999999999');
    expect(screen.getByText('Montant trop grand.')).toBeTruthy();
    type('10.000');
    expect(choices()).toHaveLength(2);
    expect(field().getAttribute('aria-invalid')).not.toBe('true');
    type('0');
    expect(screen.getByText('Obligatoire.')).toBeTruthy();
  });

  it('live: the hint stays under what was understood — an edit opens filled, a warning would never show', () => {
    renderWithProviders(<Form live start="12" />);
    expect(screen.getByText('Par exemple 350')).toBeTruthy();
    expect(seen(document.body.textContent)).toContain('Compris : 12 dinars');
  });

  it('closed while the form is held: nothing to press', () => {
    renderWithProviders(<Form disabled start="10.000" />);
    expect(screen.getAllByRole('button').every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it('in tounsi: the words, and the figures typed left to right', () => {
    renderWithProviders(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <Form start="10.000" />
      </NextIntlClientProvider>,
    );
    expect(choices()).toEqual(['10 دينار', '10 000 دينار']);
    expect(screen.getAllByRole('status').map((one) => one.textContent)).toContain('أما مبلغ تقصد؟');
    expect(field().dir).toBe('ltr');
    type('٢٥٫٥');
    expect(seen(document.body.textContent)).toContain('اللي فهمناه: 25 دينار و500 مليم');
  });
});
