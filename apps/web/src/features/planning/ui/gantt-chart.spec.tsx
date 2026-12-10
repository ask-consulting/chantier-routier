import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import { PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';
import { formatDate } from '@/shared/lib/format';
import fr from '../../../../messages/fr.json';
import { GanttChart } from './gantt-chart';

const line = (id: string, start: string, end: string, children: IWorksiteTask[] = [], level = PlanNodeLevel.TASK): IWorksiteTask => ({
  id,
  level,
  label: id,
  isControl: false,
  plannedStart: start,
  plannedEnd: end,
  progress: 0,
  children,
});
const TASKS = [line('Chaussée', '2027-01-04', '2027-01-31', [line('Enrobés', '2027-01-04', '2027-01-10'), line('Bordures', '2027-01-11', '2027-01-31')], PlanNodeLevel.PHASE)];
const LATE = 'Finit après la fin contractuelle';

const open = (contractualEnd: string | null) =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <GanttChart tasks={TASKS} contractualEnd={contractualEnd} />
    </NextIntlClientProvider>,
  );

afterEach(cleanup);

describe('the Gantt chart and the market’s last day (docs/28)', () => {
  it('draws it on every line, says it in words, and marks the lines ending after it', () => {
    open('2027-01-20');
    expect(screen.getByText(`Fin contractuelle : ${formatDate('2027-01-20', 'fr')}`)).toBeTruthy();
    expect(screen.getAllByTestId('contract-end')).toHaveLength(3);
    // Bordures and its phase end on the 31st.
    expect(screen.getAllByText(LATE).filter((node) => node.className === 'sr-only')).toHaveLength(2);
    expect(document.querySelectorAll('[data-late]')).toHaveLength(2);
  });

  it('a line ending on the last day is in time', () => {
    open('2027-01-31');
    expect(screen.queryByText(LATE)).toBeNull();
    expect(document.querySelector('[data-late]')).toBeNull();
  });

  it('widens the chart to a last day past the planning', () => {
    open('2027-02-28');
    // February shows on the scale: the line falls inside the chart.
    expect(screen.getByText(new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date('2027-02-01T00:00:00Z')))).toBeTruthy();
    expect(screen.queryByText(LATE)).toBeNull();
  });

  it('draws nothing of it without a last day', () => {
    open(null);
    expect(screen.queryByTestId('contract-end')).toBeNull();
    expect(screen.queryByText(/Fin contractuelle/)).toBeNull();
  });
});
