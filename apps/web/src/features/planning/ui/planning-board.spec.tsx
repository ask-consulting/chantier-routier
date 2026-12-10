import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';
import ar from '../../../../messages/ar.json';
import fr from '../../../../messages/fr.json';
import { formatDate } from '@/shared/lib/format';
import { PlanningBoard } from './planning-board';

const line = (id: string, start: string, end: string, children: IWorksiteTask[] = [], level = PlanNodeLevel.SUBTASK): IWorksiteTask => ({
  id,
  level,
  label: id,
  isControl: false,
  plannedStart: start,
  plannedEnd: end,
  progress: 0,
  children,
});
const TASKS = [
  line('Chaussée', '2027-01-04', '2027-01-31', [line('Couche de base', '2027-01-04', '2027-01-31', [line('Enrobés', '2027-01-04', '2027-01-10'), line('Bordures', '2027-01-11', '2027-01-31')], PlanNodeLevel.TASK)], PlanNodeLevel.PHASE),
];

function open(locale: 'fr' | 'ar' = 'fr', contractualEnd: string | null = null) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ar' ? ar : fr}>
      <PlanningBoard tasks={TASKS} contractualEnd={contractualEnd} />
    </NextIntlClientProvider>,
  );
}
const separator = () => screen.getByRole('separator', { name: /Largeur de l’arbre|عرض الشجرة/ });
const treeWidth = () => Number(separator().getAttribute('aria-valuenow'));

beforeEach(() => {
  window.sessionStorage.clear();
  // jsdom lays nothing out: the board is 1200 pixels wide.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 1200, width: 1200, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  cleanup();
});

describe('the planning board (behind PLANNING_V2_READY)', () => {
  it('folds each line, and every line at once', () => {
    open();
    // Opens on phases and tasks: the subtasks one click away.
    expect(screen.queryByText('Enrobés')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Plier ou déplier Couche de base' }));
    expect(screen.getByText('Enrobés')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tout replier' }));
    expect(screen.queryByText('Couche de base')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tout déplier' }));
    expect(screen.getByText('Bordures')).toBeTruthy();
  });

  it('hides the tree whole, and keeps its width and whether it shows for the tab', () => {
    const first = open();
    fireEvent.keyDown(separator(), { key: 'ArrowRight' });
    expect(treeWidth()).toBe(296);
    fireEvent.click(screen.getByRole('button', { name: 'Masquer l’arbre' }));
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.queryByText('Chaussée')).toBeNull();
    first.unmount();

    open();
    fireEvent.click(screen.getByRole('button', { name: 'Afficher l’arbre' }));
    expect(treeWidth()).toBe(296);
  });

  it('brings a width kept on a wider screen back within half of this one', () => {
    window.sessionStorage.setItem('chantia.planning.tree', JSON.stringify({ width: 1000, hidden: false }));
    open();
    expect(treeWidth()).toBe(600);
  });

  it('keeps the tree within half of the board as the window narrows or the phone turns — and the width chosen for a wider one', () => {
    const board = (width: number) => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, right: width, width, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
    };
    open();
    fireEvent.keyDown(separator(), { key: 'End' });
    expect(treeWidth()).toBe(600);
    // 375 pixels wide, as a phone held upright: the tree takes half, the chart stays.
    board(375);
    expect(treeWidth()).toBe(188);
    expect(screen.getByRole('list', { name: 'Lignes du planning' }).style.width).toBe('188px');
    // Wide again: the width chosen comes back — it was never written over.
    board(1200);
    expect(treeWidth()).toBe(600);
    expect(JSON.parse(window.sessionStorage.getItem('chantia.planning.tree')!).width).toBe(600);
  });

  it('keeps a width chosen on a wider screen while a narrower one shows it smaller', () => {
    window.sessionStorage.setItem('chantia.planning.tree', JSON.stringify({ width: 1000, hidden: false }));
    open();
    expect(treeWidth()).toBe(600);
    expect(JSON.parse(window.sessionStorage.getItem('chantia.planning.tree')!).width).toBe(1000);
  });

  it('sets the tree’s width by keyboard and by pointer — readable, never past half the board', () => {
    open();
    fireEvent.keyDown(separator(), { key: 'Home' });
    expect(treeWidth()).toBe(160);
    fireEvent.keyDown(separator(), { key: 'End' });
    expect(treeWidth()).toBe(600);
    fireEvent.pointerDown(separator(), { pointerId: 1, clientX: 600 });
    fireEvent.pointerMove(separator(), { pointerId: 1, clientX: 350 });
    fireEvent.pointerUp(separator(), { pointerId: 1 });
    expect(treeWidth()).toBe(350);
    // Released: moving no longer resizes.
    fireEvent.pointerMove(separator(), { pointerId: 1, clientX: 200 });
    expect(treeWidth()).toBe(350);
    // The bound is said: half of the board.
    expect(separator().getAttribute('aria-valuemax')).toBe('600');
  });

  it('ends a drag the system cancels, or whose capture is lost — moving no longer resizes', () => {
    open();
    for (const end of [fireEvent.pointerCancel, fireEvent.lostPointerCapture]) {
      fireEvent.pointerDown(separator(), { pointerId: 1, clientX: 600 });
      fireEvent.pointerMove(separator(), { pointerId: 1, clientX: 300 });
      end(separator(), { pointerId: 1 });
      fireEvent.pointerMove(separator(), { pointerId: 1, clientX: 450 });
      expect(treeWidth()).toBe(300);
    }
  });

  it('names each bar with its line and dates, read out even with the tree hidden', () => {
    open();
    expect(screen.getByRole('img', { name: /^Chaussée ·/ })).toBeTruthy();
  });

  it('zooms by day, week or month: a day 32, 12 or 4 pixels wide', () => {
    open();
    const bar = () => screen.getByTitle(/^Chaussée ·/) as HTMLElement;
    expect(bar().style.width).toBe(`${28 * 12}px`);
    fireEvent.click(screen.getByRole('button', { name: 'Jour' }));
    expect(bar().style.width).toBe(`${28 * 32}px`);
    expect(screen.getByRole('button', { name: 'Jour' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Mois' }));
    expect(bar().style.width).toBe(`${28 * 4}px`);
  });

  it('marks today on the site’s day — 23:30 in UTC on the 9th is already the 10th in Tunis', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-09T23:30:00.000Z'));
    open();
    // The 10th is the 7th day: six days of 12 pixels, then half of one.
    expect(screen.getByTestId('today').style.left).toBe(`${6 * 12 + 6}px`);
  });

  it('puts the tree where Arabic reading starts, time still left to right', () => {
    open('ar');
    expect(screen.getByRole('group', { name: 'خط الوقت متاع البرنامج' }).getAttribute('dir')).toBe('ltr');
    // Right to left, the tree is on the right: the left arrow widens it.
    fireEvent.keyDown(separator(), { key: 'ArrowLeft' });
    expect(treeWidth()).toBe(296);
    act(() => fireEvent.pointerDown(separator(), { pointerId: 1 }));
    fireEvent.pointerMove(separator(), { pointerId: 1, clientX: 900 });
    expect(treeWidth()).toBe(300);
  });
});

describe('the market’s last day on the board (docs/28)', () => {
  const LATE = 'Finit après la fin contractuelle';

  it('draws it, says it in words, and marks the lines ending after it — by a sign and a hatching, not a colour alone', () => {
    open('fr', '2027-01-20');
    fireEvent.click(screen.getByRole('button', { name: 'Tout déplier' }));
    expect(screen.getByText(`Fin contractuelle : ${formatDate('2027-01-20', 'fr')}`)).toBeTruthy();
    expect(screen.getByTestId('contract-end')).toBeTruthy();
    // Bordures, the task and the phase end on the 31st: late; Enrobés ends on the 10th.
    expect(screen.getAllByText(LATE).filter((node) => node.className === 'sr-only')).toHaveLength(3);
    const bordures = screen.getByRole('img', { name: `Bordures · ${formatDate('2027-01-11', 'fr')} – ${formatDate('2027-01-31', 'fr')} · ${LATE}` });
    expect(bordures.getAttribute('data-late')).toBe('true');
    expect(bordures.style.backgroundImage).toContain('repeating-linear-gradient');
    const enrobes = screen.getByRole('img', { name: `Enrobés · ${formatDate('2027-01-04', 'fr')} – ${formatDate('2027-01-10', 'fr')}` });
    expect(enrobes.getAttribute('data-late')).toBeNull();
  });

  it('a line ending on the last day is in time', () => {
    open('fr', '2027-01-31');
    fireEvent.click(screen.getByRole('button', { name: 'Tout déplier' }));
    expect(screen.queryByText(LATE)).toBeNull();
    expect(document.querySelector('[data-late]')).toBeNull();
  });

  it('says it in tounsi', () => {
    open('ar', '2027-01-20');
    expect(screen.getByText(`آخر نهار في الصفقة: ${formatDate('2027-01-20', 'ar')}`)).toBeTruthy();
    expect(screen.getAllByText('توفى بعد آخر نهار في الصفقة').length).toBeGreaterThan(0);
  });

  it('draws nothing of it without a last day', () => {
    open();
    expect(screen.queryByTestId('contract-end')).toBeNull();
    expect(screen.queryByText(/Fin contractuelle/)).toBeNull();
  });
});
