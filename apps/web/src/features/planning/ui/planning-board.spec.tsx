import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';
import ar from '../../../../messages/ar.json';
import fr from '../../../../messages/fr.json';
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

function open(locale: 'fr' | 'ar' = 'fr') {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ar' ? ar : fr}>
      <PlanningBoard tasks={TASKS} />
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
