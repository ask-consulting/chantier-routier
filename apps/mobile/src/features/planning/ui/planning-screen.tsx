import { CONTROL_RESULT_LABELS, siteToday, TASK_PATH_SEPARATOR, type ControlResult } from '@chantia/shared';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { I18nManager, Pressable, View } from 'react-native';
import { formatDay, siteTime } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useWorksite } from '@/features/worksites/queries';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useColors } from '@/shared/theme/use-colors';
import { space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Notice, ProgressBar, Screen } from '@/shared/ui/kit';
import { comingLines, dated, doneOverPlanned, lateLines, parentIds, scheduleNotes, type Leaf, type PlanLine, type ScheduleNote } from '../model/planning';
import { PLAN_LINKS_READY } from '../links-ready';
import { usePlanning } from '../queries';
import { useQuantitiesWaiting } from '@/features/quantities/offline/queue-provider';

type T = (key: string, values?: Record<string, string | number>) => string;

/** A name in a sentence shown: isolated, each label of a path apart — the separator itself never turned (docs/24 §5). */
const isolated = (name: string) => `\u2068${name}\u2069`;
/** « mar. 9 »: the weekday and the day, in the language — the full day where Intl cannot say it short (Hermes, to be seen on a phone). */
function shortDay(day: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN' : 'fr-TN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  } catch {
    return formatDay(day, locale);
  }
}

/** Of a control, its last result — and who made it, online only (docs/24 §4). */
function checkOf(line: PlanLine, t: T, locale: 'fr' | 'ar'): string | null {
  if (!line.isControl) {
    return null;
  }
  const check = line.lastCheck;
  if (!check) {
    return t('planning.control');
  }
  const result = CONTROL_RESULT_LABELS[check.result as ControlResult][locale];
  // The day on the site's clock: a check made at 00:30 in Tunis is that day's, not the day before (UTC).
  const day = shortDay(siteToday(new Date(check.checkedAt)), locale);
  return check.checkedByLabel ? t('planning.checkedBy', { result, day, name: check.checkedByLabel }) : t('planning.checked', { result, day });
}

/** What the links say of a lowest line (docs/33 §3.6): shown « +4 j · après « Compactage » », said in full. */
function noteOf(note: ScheduleNote | undefined, t: T, locale: 'fr' | 'ar'): { shown: string; said: string } | null {
  if (!note || (note.slipDays === 0 && note.after.length === 0 && !note.critical)) {
    return null;
  }
  // The list's comma in the reader's language: « ، » in Arabic, « , » in French (#623, front).
  const comma = locale === 'ar' ? '، ' : ', ';
  const after = note.after.length === 0 ? null : note.after.length <= 2 ? note.after.map(isolated).join(comma) : t('planning.afterMore', { tasks: note.after.slice(0, 2).map(isolated).join(comma), count: note.after.length - 2 });
  const slip = note.slipDays > 0 ? note.slipDays : null;
  return {
    shown: [slip ? t('planning.slip', { count: slip }) : null, after ? t('planning.after', { tasks: after }) : null, note.critical ? t('planning.critical') : null].filter(Boolean).join(' · '),
    said: [slip ? t('planning.slipSaid', { count: slip }) : null, after ? t('planning.after', { tasks: after }) : null, note.critical ? t('planning.critical') : null]
      .filter(Boolean)
      .join(', ')
      .replace(/[\u2066-\u2069]/g, ''),
  };
}

/** The links' line under a lowest line: red when it slips; a critical line is marked at its start edge too. */
function NoteText({ note }: { note: ScheduleNote | undefined }) {
  const colors = useColors();
  const { t, locale } = useI18n();
  const said = noteOf(note, t, locale);
  return said ? (
    <AppText variant="small" style={{ color: note!.slipDays > 0 ? colors.danger : colors.fgMuted, fontWeight: note!.critical ? '700' : '400' }}>
      {said.shown}
    </AppText>
  ) : null;
}

/** A critical line's mark: a bar on its start edge — the meaning is said in words too, never by the colour alone. */
const criticalEdge = (note: ScheduleNote | undefined, color: string) => (note?.critical ? { borderStartWidth: 3, borderStartColor: color, paddingStart: space.sm } : null);

/** One lowest line: read in one go — « Déblai, dans Terrassement, 5 jours de retard, avancement 30 % ». */
function LeafRow({ leaf, when, note }: { leaf: Leaf; when: string; note?: ScheduleNote }) {
  const colors = useColors();
  const { t, locale } = useI18n();
  const { line, path } = leaf;
  const check = checkOf(line, t, locale);
  const progress = t('planning.progress', { value: line.progress });
  const said = [line.label, path.length > 0 ? t('planning.in', { path: path.join(', ') }) : null, when, noteOf(note, t, locale)?.said, check, progress].filter(Boolean).join(', ');
  return (
    <View accessible accessibilityLabel={said} style={[{ gap: 4, paddingVertical: space.sm }, criticalEdge(note, colors.danger)]}>
      <AppText style={{ fontWeight: '600' }}>{line.label}</AppText>
      {path.length > 0 ? <AppText variant="small">{path.map(isolated).join(TASK_PATH_SEPARATOR)}</AppText> : null}
      <AppText variant="muted">{when}</AppText>
      <NoteText note={note} />
      {check ? <Badge tone="signal">{check}</Badge> : null}
      <ProgressBar value={line.progress} color={line.progress >= 100 ? colors.success : colors.primary} />
    </View>
  );
}

/** What a lowest line has to say for itself (docs/27): a control's result, done or to do, done over planned, or a percentage to requalify. */
function stateOf(line: PlanLine, t: T, locale: 'fr' | 'ar'): string | null {
  if (line.isControl) {
    return checkOf(line, t, locale);
  }
  if (line.doneAt) {
    return t('planning.doneOn', { day: shortDay(siteToday(new Date(line.doneAt)), locale) });
  }
  if (line.progressBy === 'done') {
    return t('planning.toDo');
  }
  if (line.progressBy === 'requalify') {
    return t('planning.requalify', { value: line.progress });
  }
  if (line.measure) {
    // The unit as the schedule writes it, in every language: the one the site reads on its documents.
    return t('planning.measured', { figures: doneOverPlanned(line.measure, line.measure.unit) });
  }
  return null;
}

/** One line of the whole tree: a parent opens and closes, every level down; a lowest line says its state. */
function TreeLine({ line, depth, open, toggle, notes }: { line: PlanLine; depth: number; open: ReadonlySet<string>; toggle: (id: string) => void; notes: ReadonlyMap<string, ScheduleNote> }) {
  const colors = useColors();
  const { t, locale } = useI18n();
  const dates = line.plannedStart && line.plannedEnd ? t('planning.dates', { start: shortDay(line.plannedStart, locale), end: shortDay(line.plannedEnd, locale) }) : t('planning.noDates');
  const parent = line.children.length > 0;
  const expanded = parent && open.has(line.id);
  const waiting = useQuantitiesWaiting()(line.id);
  const state = parent ? null : [stateOf(line, t, locale), waiting > 0 ? t('planning.waiting', { count: waiting }) : null].filter(Boolean).join(' · ') || null;
  // Said without the isolates: a reader reads the words, not the marks.
  const note = parent ? undefined : notes.get(line.id);
  const said = [line.label, dates, noteOf(note, t, locale)?.said, state?.replace(/[\u2066-\u2069]/g, ''), t('planning.progress', { value: line.progress })].filter(Boolean).join(', ');
  const body = (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        {parent ? (
          // Down once open; closed, it points forward in the reading direction — flipped right to left.
          expanded ? (
            <ChevronDown size={18} color={colors.fgMuted} />
          ) : (
            <ChevronRight size={18} color={colors.fgMuted} style={{ transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] }} />
          )
        ) : null}
        <AppText style={{ flex: 1, fontWeight: depth === 0 ? '700' : parent ? '600' : '400' }}>{line.label}</AppText>
      </View>
      <AppText variant="small">{`${dates} · ${line.progress} %`}</AppText>
      <NoteText note={note} />
      {state ? <AppText variant="small" style={line.doneAt ? { color: colors.success } : undefined}>{state}</AppText> : null}
      <ProgressBar value={line.progress} color={line.progress >= 100 ? colors.success : colors.primary} />
    </>
  );
  return (
    <View style={{ paddingStart: Math.min(depth, 3) * space.md }}>
      {parent ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={said} onPress={() => toggle(line.id)} style={{ gap: 4, paddingVertical: space.sm, minHeight: 44 }}>
          {body}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={said} style={[{ gap: 4, paddingVertical: space.sm }, criticalEdge(note, colors.danger)]}>
          {body}
        </View>
      )}
      {expanded ? line.children.map((child) => <TreeLine key={child.id} line={child} depth={depth + 1} open={open} toggle={toggle} notes={notes} />) : null}
    </View>
  );
}

/** The whole planning, folded at first: every level opens, all at once too. */
function Tree({ lines, notes }: { lines: readonly PlanLine[]; notes: ReadonlyMap<string, ScheduleNote> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const all = parentIds(lines);
  const toggle = (id: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  return (
    <>
      {all.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          <Button onPress={() => setOpen(new Set(all))} disabled={open.size === all.length}>
            {t('planning.expandAll')}
          </Button>
          <Button onPress={() => setOpen(new Set())} disabled={open.size === 0}>
            {t('planning.collapseAll')}
          </Button>
        </View>
      ) : null}
      {lines.map((line) => (
        <TreeLine key={line.id} line={line} depth={0} open={open} toggle={toggle} notes={notes} />
      ))}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card style={{ padding: space.lg, gap: space.xs }}>
      <View accessibilityRole="header">
        <AppText variant="heading">{title}</AppText>
      </View>
      {children}
    </Card>
  );
}

/**
 * The worksite's planning, to read (docs/24): what is late, what starts or
 * ends in the next seven days, and every phase. No Gantt on a phone.
 */
export function PlanningScreen({ worksiteId }: { worksiteId: string }) {
  const { t, locale } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const worksite = useWorksite(accountId, worksiteId);
  const planning = usePlanning(accountId, worksiteId);
  const today = siteToday(new Date());
  if (planning.isPending) {
    return <Screen>{null}</Screen>;
  }
  if (planning.isError) {
    return (
      <Screen>
        <AppText variant="muted">{t('planning.unreadable')}</AppText>
      </Screen>
    );
  }
  const lines = dated(planning.data.value.lines);
  // The links read only once open (docs/33 §3.6): closed, none is kept, and no note is shown.
  const notes = PLAN_LINKS_READY ? scheduleNotes(lines, planning.data.value.links, today) : new Map<string, ScheduleNote>();
  const late = lateLines(lines, today);
  const coming = comingLines(lines, today);
  const keptAt = planning.data.keptAt;
  const head = worksite.data?.value;
  return (
    <Screen>
      {keptAt !== null ? (
        <Notice>{t('planning.keptAt', { day: formatDay(siteToday(new Date(keptAt)), locale), time: siteTime(new Date(keptAt).toISOString(), locale) })}</Notice>
      ) : null}
      {head ? (
        <View style={{ gap: 2, paddingHorizontal: space.md }}>
          <AppText>{t('planning.head', { progress: head.progress, planned: head.plannedProgress })}</AppText>
          {head.delayDays > 0 ? <AppText variant="muted">{t('planning.lateBy', { count: head.delayDays })}</AppText> : null}
        </View>
      ) : null}
      {lines.length === 0 ? <AppText variant="muted">{t('planning.empty')}</AppText> : null}
      {late.length > 0 ? (
        <Section title={t('planning.late')}>
          {late.map((leaf) => (
            <LeafRow key={leaf.line.id} leaf={leaf} when={t('planning.lateBy', { count: leaf.days })} note={notes.get(leaf.line.id)} />
          ))}
        </Section>
      ) : null}
      {coming.length > 0 ? (
        <Section title={t('planning.coming')}>
          {coming.map((one) => (
            <LeafRow
              key={one.line.id}
              leaf={one}
              note={notes.get(one.line.id)}
              when={one.kind === 'both' ? t('planning.both', { start: shortDay(one.line.plannedStart!, locale), end: shortDay(one.line.plannedEnd!, locale) }) : t(`planning.${one.kind}`, { day: shortDay(one.on, locale) })}
            />
          ))}
        </Section>
      ) : null}
      {lines.length > 0 ? (
        <Section title={t('planning.all')}>
          <Tree lines={lines} notes={notes} />
        </Section>
      ) : null}
    </Screen>
  );
}
