import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanNodeLevel, TaskLinkKind, type ITaskLink, type IWorksiteTask } from '@chantia/shared';
import ar from '../../../../messages/ar.json';
import fr from '../../../../messages/fr.json';
import { formatDate } from '@/shared/lib/format';
import { PlanningBoard } from './planning-board';

const line = (id: string, start: string, end: string, over: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.SUBTASK,
  label: id,
  isControl: false,
  plannedStart: start,
  plannedEnd: end,
  progress: 0,
  children: [],
  ...over,
});
const link = (id: string, predecessorId: string, successorId: string, lagDays = 0): ITaskLink => ({ id, predecessorId, successorId, kind: TaskLinkKind.FINISH_START, lagDays });

// Today the 15th: « Terrassement » was due from the 4th and has not started — it starts today at the earliest,
// and « Compactage », after it, slips as much. « Bordures » ends before them: it has a float.
const TASKS = [
  line('Chaussée', '2027-01-04', '2027-01-20', {
    level: PlanNodeLevel.PHASE,
    children: [line('Terrassement', '2027-01-04', '2027-01-08'), line('Compactage', '2027-01-09', '2027-01-12'), line('Bordures', '2027-01-16', '2027-01-20'), line('Réception', '2027-01-03', '2027-01-03', { isMilestone: true, progress: 100 })],
  }),
];
const LINKS = [link('l1', 'Terrassement', 'Compactage')];

function open({ locale = 'fr', links = LINKS }: { locale?: 'fr' | 'ar'; links?: readonly ITaskLink[] | null } = {}) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ar' ? ar : fr}>
      <PlanningBoard tasks={TASKS} links={links ?? undefined} />
    </NextIntlClientProvider>,
  );
}
const expectedBar = (label: string) => screen.getByRole('img', { name: new RegExp(`^${label} · `) });
const treeRow = (label: string) => within(screen.getByRole('list', { name: /Lignes du planning|سطور/ })).getByText(label).closest('li')!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-15T09:00:00.000Z'));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 1200, width: 1200, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
});

describe('the planning with its links (docs/33 §3.6)', () => {
  it('says each line to a screen reader: planned, expected, its delay, what it waits for, critical', () => {
    open();
    expect(expectedBar('Compactage').getAttribute('aria-label')).toBe(
      `Compactage · prévu du ${formatDate('2027-01-09', 'fr')} au ${formatDate('2027-01-12', 'fr')} · attendu au ${formatDate('2027-01-23', 'fr')} · attendue 11 jours après la date prévue · après « \u2068Terrassement\u2069 » · décide de la date de fin`,
    );
    // On time and beside the path: no delay, nothing before it, not critical.
    expect(expectedBar('Bordures').getAttribute('aria-label')).toBe(`Bordures · prévu du ${formatDate('2027-01-16', 'fr')} au ${formatDate('2027-01-20', 'fr')} · attendu au ${formatDate('2027-01-20', 'fr')}`);
  });

  it('writes « +N j » at the end of a line that slips, for whoever does not see the red', () => {
    open();
    expect(screen.getAllByTestId('slip').map((each) => each.textContent)).toEqual(['\u2066+11 j\u2069', '\u2066+11 j\u2069']);
    expect(expectedBar('Compactage').getAttribute('data-slip')).toBe('true');
    expect(expectedBar('Bordures').hasAttribute('data-slip')).toBe(false);
  });

  it('names first the line that pushes it, then the others in the links’ order — as the phone does', () => {
    // « Bordures » comes first among the links but pushes nothing (20 days before); « Terrassement » pushes « Compactage ».
    open({ links: [link('l2', 'Bordures', 'Compactage', -20), ...LINKS] });
    expect(expectedBar('Compactage').getAttribute('aria-label')).toMatch(/après « \u2068Terrassement\u2069 », « \u2068Bordures\u2069 »/);
  });

  it('in Arabic, the delay takes its plural form — the words of the phone (#623)', () => {
    open({ locale: 'ar' });
    expect(screen.getAllByTestId('slip').map((each) => each.textContent)).toEqual(['\u2066+11\u2069 نهار', '\u2066+11\u2069 نهار']);
    expect(expectedBar('Compactage').getAttribute('aria-label')).toContain('تكمل 11 نهار بعد الوقت اللي كان مقرّر');
    expect(expectedBar('Compactage').getAttribute('aria-label')).toContain('هي اللي تقرّر وقتاش يكمل الحضيرة');
  });

  it('draws an elbow from the predecessor’s expected end to its successor’s start, never read', () => {
    open();
    const arrows = screen.getByTestId('link-arrows');
    expect(arrows.getAttribute('aria-hidden')).toBe('true');
    // Row 2 (Terrassement) ends on the 19th, row 3 (Compactage) starts on the 20th: one day on, one row down.
    const path = arrows.querySelector('[data-link="l1"]')!.getAttribute('d')!;
    const [, fromX, fromY, toY, toX] = /^M (\S+) (\S+) V (\S+) H (\S+)$/.exec(path)!.map(Number);
    // Under the header row (32 px), each row 32 px: Terrassement is the second row, Compactage the third — their middles.
    expect([fromY, toY]).toEqual([32 + 32 + 16, 32 + 2 * 32 + 16]);
    expect(toX).toBe(fromX);
  });

  it('marks the critical lines, and shows them alone on « Ce qui décide de la fin »', () => {
    open();
    expect(treeRow('Terrassement').getAttribute('data-critical')).toBe('true');
    expect(treeRow('Bordures').hasAttribute('data-critical')).toBe(false);
    // The same width of border on every line: a critical one is marked, never shifted against the others.
    expect(treeRow('Bordures').className.split(' ')).toContain('border-s-4');
    expect(treeRow('Bordures').className.split(' ')).toContain('border-transparent');
    const filter = screen.getByRole('button', { name: 'Ce qui décide de la fin' });
    fireEvent.click(filter);
    expect(filter.getAttribute('aria-pressed')).toBe('true');
    const tree = screen.getByRole('list', { name: 'Lignes du planning' });
    expect(within(tree).queryByText('Bordures')).toBeNull();
    expect(within(tree).queryByText('Chaussée')).toBeNull();
    expect(within(tree).getByText('Terrassement')).toBeTruthy();
    expect(within(tree).getByText('Compactage')).toBeTruthy();
    fireEvent.click(filter);
    expect(within(tree).getByText('Bordures')).toBeTruthy();
  });

  it('draws a milestone as a diamond, solid once done', () => {
    open();
    expect(expectedBar('Réception').getAttribute('data-milestone')).toBe('done');
  });

  it('in Arabic, says it in Arabic, the chart still running left to right with its arrows', () => {
    open({ locale: 'ar' });
    expect(expectedBar('Compactage').getAttribute('aria-label')).toContain('بعد «');
    expect(screen.getByTestId('link-arrows').closest('[dir]')?.getAttribute('dir')).toBe('ltr');
  });

  it('without links — the switch closed — is the chart of before: one bar a line, no filter, no arrow', () => {
    open({ links: null });
    expect(screen.queryByRole('button', { name: 'Ce qui décide de la fin' })).toBeNull();
    expect(screen.queryByTestId('link-arrows')).toBeNull();
    expect(screen.queryByTestId('slip')).toBeNull();
    expect(screen.getByRole('img', { name: new RegExp(`^Compactage · ${formatDate('2027-01-09', 'fr')}`) })).toBeTruthy();
  });
});
