'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PlanNodeLevel, scheduleWindow, siteToday, type ExpectedLine, type ITaskLink, type IWorksiteTask } from '@chantia/shared';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { formatDate } from '@/shared/lib/format';
import { ChevronDownIcon, ChevronRightIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui';
import { endsAfter, initiallyCollapsed, LATE_HATCH, visibleRows, windowWith } from '../model/gantt';
import { arrowPath, linkArrows, linksInto, lowestLines, planSchedule } from '../model/links';
import { ContractEndLegend, EndsLate } from './contract-end';
import { barPixels, clampTree, DAY_PX, dayOffset, keepLayout, parentIds, readLayout, ticks, TREE_MIN, ZOOMS, type TreeLayout, type Zoom } from '../model/timeline';

const ROW = 'h-8';
/** A row's height in pixels — `h-8` — to place the arrows; the header row is one too. */
const ROW_PX = 32;
/** Where a bar sits on the chart, in pixels: time runs left to right, Arabic included. */
type Bar = ReturnType<typeof barPixels>;
const STEP = 16;
const SCALE: Record<Zoom, Intl.DateTimeFormatOptions> = {
  day: { day: 'numeric' },
  week: { day: 'numeric', month: 'short' },
  month: { month: 'short', year: '2-digit' },
};
const session = () => (typeof window === 'undefined' ? undefined : window.sessionStorage);

/**
 * The planning, its tree beside its chart (behind PLANNING_V2_READY): every
 * line folds, the tree hides whole and its width is set by hand — kept for the
 * tab — and the chart zooms by day, week or month.
 *
 * The tree sits where reading starts: on the right in Arabic. Time always runs
 * left to right (`dir="ltr"`), as on the site's printed schedules.
 */
export function PlanningBoard({
  tasks,
  contractualEnd = null,
  onEdit,
  links,
}: {
  tasks: readonly IWorksiteTask[];
  /** The market's last day: a dashed line, and the lines ending after it marked. */
  contractualEnd?: string | null;
  onEdit?: (task: IWorksiteTask) => void;
  /**
   * The planning's links (docs/33, behind PLAN_LINKS_READY): absent, the chart
   * is the one before them. Present — empty too — each lowest line shows its
   * expected dates beside its planned ones.
   */
  links?: readonly ITaskLink[];
}) {
  const t = useTranslations('planning');
  const locale = useLocale() as Locale;
  const rtl = locale === 'ar';
  const [collapsed, setCollapsed] = useState(() => initiallyCollapsed(tasks));
  const [zoom, setZoom] = useState<Zoom>('week');
  // Read once mounted: the server has no tab, and the first paint must match it.
  // The width the person chose, kept as chosen: a narrow screen bounds what is shown, never what is kept.
  const [layout, setLayout] = useState<TreeLayout | null>(null);
  // The board's own width, followed as the window or the phone turns: 0 until measured.
  const [room, setRoom] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [criticalOnly, setCriticalOnly] = useState(false);
  const today = siteToday(new Date());
  // Worked out by shared, the same as the API's and the phone's: nothing recomputed here.
  const schedule = useMemo(() => (links ? planSchedule(tasks, links, today) : null), [tasks, links, today]);
  const span = useMemo(() => {
    const planned = windowWith(scheduleWindow(tasks), contractualEnd);
    // Wide enough for the expected ends too: a line pushed past the planning stays on the chart.
    return windowWith(planned, schedule?.end ?? null);
  }, [tasks, contractualEnd, schedule]);
  const rows = useMemo(
    () =>
      schedule && criticalOnly
        ? lowestLines(tasks)
            .filter((task) => schedule.lines.get(task.id)?.critical)
            .map((task) => ({ task, depth: 0 }))
        : visibleRows(tasks, collapsed),
    [tasks, collapsed, schedule, criticalOnly],
  );
  const labels = useMemo(() => new Map(lowestLines(tasks).map((task) => [task.id, task.label])), [tasks]);
  const before = useMemo(() => linksInto(links ?? []), [links]);
  const parents = useMemo(() => parentIds(tasks), [tasks]);

  useEffect(() => {
    setLayout(readLayout(session()));
  }, []);
  const measured = Boolean(span);
  useEffect(() => {
    const box = frame.current;
    if (!box) {
      return;
    }
    const measure = () => setRoom(box.getBoundingClientRect().width);
    measure();
    // Where the browser follows an element's size, the board's; otherwise the window's.
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(box);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measured]);
  useEffect(() => {
    if (layout) {
      keepLayout(session(), layout);
    }
  }, [layout]);

  if (!span) {
    return <p className="text-sm text-fg-muted">{t('noDates')}</p>;
  }
  const tree = layout ?? { width: 280, hidden: false };
  const available = () => frame.current?.getBoundingClientRect().width ?? 0;
  // Within half of the board as it is now: a width kept on a wider screen comes back there.
  const shown = room > 0 ? clampTree(tree.width, room) : tree.width;
  const resize = (width: number) => setLayout({ ...tree, width: clampTree(width, available()) });
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  const onKey = (event: KeyboardEvent) => {
    // The separator moves the way the arrow points; the tree grows towards the chart.
    const towardsChart = rtl ? 'ArrowLeft' : 'ArrowRight';
    const away = rtl ? 'ArrowRight' : 'ArrowLeft';
    const to = { [towardsChart]: shown + STEP, [away]: shown - STEP, Home: TREE_MIN, End: Number.POSITIVE_INFINITY }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      resize(to);
    }
  };
  const onMove = (event: PointerEvent) => {
    const box = frame.current?.getBoundingClientRect();
    if (dragging.current && box) {
      resize(rtl ? box.right - event.clientX : event.clientX - box.left);
    }
  };

  const scale = new Intl.DateTimeFormat(intlLocale(locale), { ...SCALE[zoom], timeZone: 'UTC' });
  const width = (ticks(span, 'day').length) * DAY_PX[zoom];
  const now = today >= span.start && today <= span.end ? dayOffset(span, today, zoom) + DAY_PX[zoom] / 2 : null;
  // After its last day: a line ending on it is drawn up to the line, never across.
  const end = contractualEnd === null ? null : dayOffset(span, contractualEnd, zoom) + DAY_PX[zoom];

  return (
    <div className="flex flex-col gap-3">
      {contractualEnd !== null && <ContractEndLegend day={contractualEnd} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setCollapsed(new Set())} disabled={collapsed.size === 0}>
          {t('board.expandAll')}
        </Button>
        <Button size="sm" onClick={() => setCollapsed(new Set(parents))} disabled={parents.every((id) => collapsed.has(id))}>
          {t('board.collapseAll')}
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={tree.hidden} onClick={() => setLayout({ ...tree, hidden: !tree.hidden })}>
          {t(tree.hidden ? 'board.showTree' : 'board.hideTree')}
        </Button>
        {schedule && (
          <Button size="sm" variant="ghost" aria-pressed={criticalOnly} onClick={() => setCriticalOnly(!criticalOnly)}>
            {t('links.criticalOnly')}
          </Button>
        )}
        <div role="group" aria-label={t('board.zoom')} className="ms-auto flex gap-1">
          {ZOOMS.map((each) => (
            <Button key={each} size="sm" variant={each === zoom ? 'primary' : 'secondary'} aria-pressed={each === zoom} onClick={() => setZoom(each)}>
              {t(`board.zoomBy.${each}`)}
            </Button>
          ))}
        </div>
      </div>

      <div ref={frame} className="flex min-w-0 rounded-surface border border-border text-sm">
        {!tree.hidden && (
          <>
            <ul className="shrink-0 overflow-hidden" style={{ width: shown }} aria-label={t('board.tree')}>
              <li className={cn(ROW, 'border-b border-border')} aria-hidden />
              {rows.map(({ task, depth }) => {
                const parent = task.children.length > 0;
                const open = parent && !collapsed.has(task.id);
                const critical = schedule?.lines.get(task.id)?.critical === true;
                return (
                  <li
                    key={task.id}
                    data-critical={critical || undefined}
                    // The width kept on every line once the links show: a critical one is marked, never shifted.
                    className={cn(ROW, 'flex min-w-0 items-center px-2', schedule && 'border-s-4', critical ? 'border-danger' : schedule && 'border-transparent')}
                    style={{ paddingInlineStart: `${0.5 + depth}rem` }}
                  >
                    {parent ? (
                      <button type="button" className="me-1 shrink-0 text-fg-muted" aria-expanded={open} aria-label={t('toggle', { label: task.label })} onClick={() => toggle(task.id)}>
                        {open ? <ChevronDownIcon className="size-4" aria-hidden /> : <ChevronRightIcon className="size-4 rtl:rotate-180" aria-hidden />}
                      </button>
                    ) : (
                      <span className="me-1 w-4 shrink-0" />
                    )}
                    {/* A quality check, as the chart of today marks it: a sign, and its word for a screen reader. */}
                    {task.isControl && (
                      <span className="me-1 shrink-0 text-signal" title={t('control')}>
                        <span aria-hidden>◆</span>
                        <span className="sr-only">{t('control')}</span>
                      </span>
                    )}
                    {!parent && onEdit ? (
                      <button type="button" dir="auto" className="min-w-0 truncate text-start hover:underline" title={task.label} aria-label={t('editDates', { label: task.label })} onClick={() => onEdit(task)}>
                        {task.label}
                      </button>
                    ) : (
                      <span dir="auto" title={task.label} className={cn('min-w-0 truncate', task.level === PlanNodeLevel.PHASE && 'font-semibold')}>
                        {task.label}
                      </span>
                    )}
                    {endsAfter(task, contractualEnd) && <EndsLate />}
                  </li>
                );
              })}
            </ul>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t('board.resize')}
              aria-valuemin={TREE_MIN}
              aria-valuenow={shown}
              // Half of the board, never under the least: what the keys and the pointer stop at.
              aria-valuemax={clampTree(Number.MAX_SAFE_INTEGER, available())}
              tabIndex={0}
              className="w-1.5 shrink-0 cursor-col-resize touch-none bg-border hover:bg-primary focus-visible:bg-primary focus-visible:outline-none"
              onKeyDown={onKey}
              onPointerDown={(event) => {
                dragging.current = true;
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={onMove}
              // A drag ends however it ends: released, cancelled by the system, or its capture lost.
              onPointerUp={() => {
                dragging.current = false;
              }}
              onPointerCancel={() => {
                dragging.current = false;
              }}
              onLostPointerCapture={() => {
                dragging.current = false;
              }}
            />
          </>
        )}

        <div className="min-w-0 flex-1 overflow-x-auto" dir="ltr" aria-label={t('board.chart')} role="group">
          <div className="relative" style={{ width }}>
            <div className={cn(ROW, 'relative border-b border-border text-xs text-fg-muted')}>
              {ticks(span, zoom).map((day) => (
                <span key={day} className="absolute top-2 whitespace-nowrap ps-1" style={{ left: dayOffset(span, day, zoom) }}>
                  {scale.format(new Date(`${day}T12:00:00.000Z`))}
                </span>
              ))}
            </div>
            {rows.map(({ task }) => {
              const bar = task.plannedStart && task.plannedEnd ? barPixels(span, task.plannedStart, task.plannedEnd, zoom) : null;
              const parent = task.children.length > 0;
              const late = endsAfter(task, contractualEnd);
              const said = `${task.label} · ${formatDate(task.plannedStart, locale)} – ${formatDate(task.plannedEnd, locale)}${late ? ` · ${t('contractEnd.endsLate')}` : ''}`;
              const expected = schedule?.lines.get(task.id);
              if (bar && expected) {
                // The line that pushes it first, then the others in the links' order — as the phone says it.
                const waits = (before.get(task.id) ?? []).map((link) => link.predecessorId);
                const ordered = expected.pushedBy !== null && waits.includes(expected.pushedBy) ? [expected.pushedBy, ...waits.filter((id) => id !== expected.pushedBy)] : waits;
                const after = ordered.flatMap((id) => labels.get(id) ?? []);
                return (
                  <ScheduledRow
                    key={task.id}
                    task={task}
                    planned={bar}
                    expected={expected}
                    place={barPixels(span, expected.expectedStart, expected.expectedEnd, zoom)}
                    said={[
                      task.label,
                      t('links.saidPlanned', { start: formatDate(task.plannedStart, locale), end: formatDate(task.plannedEnd, locale) }),
                      t('links.saidExpected', { end: formatDate(expected.expectedEnd, locale) }),
                      ...(expected.slipDays > 0 ? [t('links.saidSlip', { days: expected.slipDays })] : []),
                      ...(after.length > 0 ? [t('links.saidAfter', { labels: after.map((label) => `« \u2068${label}\u2069 »`).join(', ') })] : []),
                      ...(expected.critical ? [t('links.saidCritical')] : []),
                      ...(late ? [t('contractEnd.endsLate')] : []),
                    ].join(' · ')}
                    slipLabel={t('links.slip', { days: expected.slipDays })}
                  />
                );
              }
              return (
                <div key={task.id} className={cn(ROW, 'relative')}>
                  {bar && (
                    <span
                      // Read out even with the tree hidden: the bar says its line and its dates.
                      role="img"
                      aria-label={said}
                      title={said}
                      data-late={late || undefined}
                      className={cn('absolute rounded', parent ? 'inset-y-3 bg-fg-subtle' : cn('inset-y-2', task.isControl ? 'bg-signal' : 'bg-primary'))}
                      style={{ left: bar.left, width: Math.max(bar.width, 3), backgroundImage: late ? LATE_HATCH : undefined }}
                    />
                  )}
                </div>
              );
            })}
            {schedule && links && links.length > 0 && (
              <LinkArrows
                links={links}
                rows={rows.map(({ task }) => task.id)}
                width={width}
                place={(id) => {
                  const line = schedule.lines.get(id);
                  return line ? barPixels(span, line.expectedStart, line.expectedEnd, zoom) : null;
                }}
              />
            )}
            {end !== null && <span data-testid="contract-end" aria-hidden className="pointer-events-none absolute inset-y-0 border-s-2 border-dashed border-fg" style={{ left: end }} />}
            {now !== null && <span data-testid="today" className="pointer-events-none absolute inset-y-0 w-px bg-danger" style={{ left: now }} title={t('board.today')} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A lowest line with its links (docs/33 §3.6): the planned bar, thin and pale
 * on top; the expected one under it, solid up to the progress and hatched
 * beyond, red once it slips — and « +4 j » written at its end, for whoever
 * does not see the colour. A milestone is a diamond, solid once done. The
 * sentence says it all to a screen reader; the arrows are not read.
 */
function ScheduledRow({
  task,
  planned,
  expected,
  place,
  said,
  slipLabel,
}: {
  task: IWorksiteTask;
  planned: Bar;
  expected: ExpectedLine;
  place: Bar;
  said: string;
  slipLabel: string;
}) {
  const slips = expected.slipDays > 0;
  if (task.isMilestone) {
    const done = task.progress >= 100;
    return (
      <div className={cn(ROW, 'relative')}>
        <span
          role="img"
          aria-label={said}
          title={said}
          data-milestone={done ? 'done' : 'open'}
          className={cn('absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2', slips ? 'border-danger' : 'border-primary', done && (slips ? 'bg-danger' : 'bg-primary'))}
          style={{ left: place.left + place.width / 2 }}
        />
        {slips && (
          <span aria-hidden className="absolute top-1.5 ps-3 text-xs font-semibold whitespace-nowrap text-danger" style={{ left: place.left + place.width / 2 }}>
            {slipLabel}
          </span>
        )}
      </div>
    );
  }
  const progress = Math.max(0, Math.min(100, task.progress));
  return (
    <div className={cn(ROW, 'relative')}>
      <span aria-hidden data-bar="planned" className="absolute top-1 h-1.5 rounded bg-primary/30" style={{ left: planned.left, width: Math.max(planned.width, 3) }} />
      <span
        role="img"
        aria-label={said}
        title={said}
        data-bar="expected"
        data-slip={slips || undefined}
        className={cn('absolute top-3.5 h-3 overflow-hidden rounded', slips ? 'bg-danger/40' : 'bg-primary/40')}
        style={{ left: place.left, width: Math.max(place.width, 3), backgroundImage: LATE_HATCH }}
      >
        <span className={cn('block h-full', slips ? 'bg-danger' : 'bg-primary')} style={{ width: `${progress}%` }} />
      </span>
      {slips && (
        <span aria-hidden data-testid="slip" className="absolute top-2.5 ps-1 text-xs font-semibold whitespace-nowrap text-danger" style={{ left: place.left + Math.max(place.width, 3) }}>
          {slipLabel}
        </span>
      )}
    </div>
  );
}

/**
 * The links between rows shown, as elbows from a predecessor's expected end to
 * its successor's expected start. Never read: the row's sentence names what
 * comes before. The chart runs left to right in Arabic too, the arrows with it.
 */
function LinkArrows({
  links,
  rows,
  width,
  place,
}: {
  links: readonly ITaskLink[];
  rows: readonly string[];
  width: number;
  place: (id: string) => Bar | null;
}) {
  // Below the header row: a row's middle.
  const rowY = new Map(rows.map((id, index) => [id, ROW_PX * (index + 1) + ROW_PX / 2]));
  const arrows = linkArrows(links, rowY, place);
  if (arrows.length === 0) {
    return null;
  }
  return (
    <svg aria-hidden data-testid="link-arrows" className="pointer-events-none absolute inset-0 text-fg-muted" width={width} height={ROW_PX * (rows.length + 1)}>
      <defs>
        <marker id="plan-link-head" viewBox="0 0 6 6" refX="6" refY="3" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 6 3 L 0 6 z" fill="currentColor" />
        </marker>
      </defs>
      {arrows.map((arrow) => (
        <path key={arrow.id} data-link={arrow.id} d={arrowPath(arrow)} fill="none" stroke="currentColor" strokeWidth={1.25} markerEnd="url(#plan-link-head)" />
      ))}
    </svg>
  );
}
