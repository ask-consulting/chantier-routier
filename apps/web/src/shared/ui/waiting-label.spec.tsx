import { act, cleanup, screen } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { Button } from './button';

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

it('a send held for want of network says so, until the network is back', () => {
  renderWithProviders(<Button loading>Enregistrer</Button>);
  const words = () => screen.getByRole('button').textContent;
  expect(words()).toBe('Enregistrer');
  act(() => onlineManager.setOnline(false));
  expect(words()).toBe('En attente du réseau');
  act(() => onlineManager.setOnline(true));
  expect(words()).toBe('Enregistrer');
});

it('a button nothing was asked of keeps its words, with or without network', () => {
  onlineManager.setOnline(false);
  renderWithProviders(<Button>Enregistrer</Button>);
  expect(screen.getByRole('button').textContent).toBe('Enregistrer');
});
