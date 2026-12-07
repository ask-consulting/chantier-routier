import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Select } from './select';

afterEach(cleanup);

describe('Select', () => {
  it('lists options under their heading, each run of one heading in its own group, the others alone', () => {
    render(
      <Select
        label="Tâche"
        options={[
          { value: '', label: 'Choisir…' },
          { value: 'a', label: 'Purges', group: 'Préparation' },
          { value: 'b', label: 'Rabotage', group: 'Préparation' },
          { value: 'c', label: 'Revêtement', group: 'Roulement' },
        ]}
      />,
    );

    const groups = screen.getAllByRole('group');
    expect(groups.map((group) => group.getAttribute('label'))).toEqual(['Préparation', 'Roulement']);
    expect(within(groups[0]!).getAllByRole('option').map((option) => option.textContent)).toEqual(['Purges', 'Rabotage']);
    // Outside any group, and still first.
    const select = screen.getByLabelText('Tâche') as HTMLSelectElement;
    expect(select.options[0]?.parentElement).toBe(select);
    expect([...select.options].map((option) => option.value)).toEqual(['', 'a', 'b', 'c']);
  });

  it('keeps two neighbouring groups of the same heading apart by their id', () => {
    render(
      <Select
        label="Tâche"
        options={[
          { value: 'a', label: 'Déblai', group: 'Terrassement', groupId: 'p1' },
          { value: 'b', label: 'Remblai', group: 'Terrassement', groupId: 'p2' },
        ]}
      />,
    );
    expect(screen.getAllByRole('group').map((group) => group.getAttribute('label'))).toEqual(['Terrassement', 'Terrassement']);
  });

  it('draws no group at all when no option names one', () => {
    render(<Select label="Statut" options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />);
    expect(screen.queryAllByRole('group')).toHaveLength(0);
  });
});
