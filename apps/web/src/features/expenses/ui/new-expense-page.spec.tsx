import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { parseAmount, validateExpense } from '../model/expense';
import { NewExpensePage } from './new-expense-page';

afterEach(cleanup);

describe('parseAmount', () => {
  it('reads dinars the way people type them, into millimes', () => {
    expect(parseAmount('350')).toBe(350_000);
    expect(parseAmount('350,5')).toBe(350_500);
    expect(parseAmount('1 250.750')).toBe(1_250_750);
    expect(parseAmount('0,001')).toBe(1);
  });

  it('refuses what is not a positive amount', () => {
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
    expect(parseAmount('12abc')).toBeNull();
    expect(parseAmount('1,0005')).toBeNull();
  });
});

describe('validateExpense', () => {
  it('names the first thing missing, in the order the form asks', () => {
    expect(validateExpense({ amount: '', category: null, worksiteId: null })).toBe('amount');
    expect(validateExpense({ amount: '10', category: null, worksiteId: null })).toBe('category');
    expect(validateExpense({ amount: '10', category: 'fuel', worksiteId: null })).toBe('worksite');
    expect(validateExpense({ amount: '10', category: 'fuel', worksiteId: 'rr117' })).toBeNull();
  });
});

describe('NewExpensePage', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:receipt');
    URL.revokeObjectURL = vi.fn();
  });

  it('asks for an amount, then for what it was for', () => {
    renderWithProviders(<NewExpensePage />);
    const submit = screen.getByRole('button', { name: 'Enregistrer la dépense' });
    fireEvent.click(submit);
    expect(screen.getByRole('alert').textContent).toContain('Indiquez un montant valide');

    fireEvent.change(screen.getByLabelText('Montant'), { target: { value: '350,5' } });
    fireEvent.click(submit);
    expect(screen.getByRole('alert').textContent).toBe('Choisissez à quoi correspond la dépense.');
  });

  it('records it, says how much and for what, and can start again', () => {
    renderWithProviders(<NewExpensePage />);
    fireEvent.change(screen.getByLabelText('Montant'), { target: { value: '350,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Carburant' }));
    fireEvent.click(screen.getByRole('button', { name: 'De ma poche' }));
    fireEvent.click(screen.getByRole('button', { name: 'Villa Ben Amor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la dépense' }));

    const status = screen.getByRole('status').textContent ?? '';
    expect(status).toMatch(/350,500/);
    expect(status).toContain('Carburant');

    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une autre dépense' }));
    expect((screen.getByLabelText('Montant') as HTMLInputElement).value).toBe('');
  });

  it('shows the receipt once photographed', () => {
    renderWithProviders(<NewExpensePage />);
    fireEvent.change(screen.getByLabelText('Photo du reçu', { selector: 'input' }), {
      target: { files: [new File(['x'], 'recu.jpg', { type: 'image/jpeg' })] },
    });
    expect(screen.getByRole('img', { name: 'Photo du reçu' }).getAttribute('src')).toBe('blob:receipt');
    expect(screen.getByText('Reçu photographié')).toBeTruthy();
  });
});
