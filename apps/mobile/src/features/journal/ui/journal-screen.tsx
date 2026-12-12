import { saysSomething, taskOptions, JOURNAL_ENTRY_KIND_LABELS, JOURNAL_PHOTOS_MAX, JOURNAL_TEXT_MAX, JournalEntryKind, Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useWorksites } from '@/features/worksites/queries';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { useKeptWords } from '@/shared/offline/not-kept';
import { useI18n } from '@/shared/i18n/i18n-provider';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { useFormPhotos } from '@/shared/lib/use-form-photos';
import { usePreparePhoto } from '@/shared/lib/use-prepare-photo';
import { dayOf } from '@/shared/lib/site-day';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { discardFile } from '@/shared/offline/photo-store';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { Said } from '@/shared/ui/said';
import { TakenPhoto } from '@/shared/ui/taken-photo';
import { fetchPlan } from '../api';
import { STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { worksiteLabels } from '@/shared/lib/same-names';
import { held, leftBehind } from '../offline/queue';
import { readDay } from '../offline/kept-day';
import { InvalidNote, useJournalQueue } from '../offline/queue-provider';

const KINDS = [JournalEntryKind.WORK_DONE, JournalEntryKind.INCIDENT, JournalEntryKind.VISIT, JournalEntryKind.NOTE];

/**
 * A note of the site journal, taken where the work is — online or not: what
 * was done, an incident, a visit, with up to six photos. It goes into the
 * phone's queue at once and leaves when it can; one key per note, so a note
 * sent twice is taken once. The day is the site's, the time the phone's.
 */
export function JournalScreen() {
  const colors = useColors();
  const { t, locale } = useI18n();
  const { user } = useSession();
  const allows = useAllows();
  const queue = useJournalQueue();
  const { takePhoto } = usePhotoPicker();
  const prepare = usePreparePhoto();
  const worksites = (useWorksites(user?.id ?? '').data?.value ?? []).filter((worksite) => allows(Permission.JOURNAL_WRITE, worksite.id));

  const [chosen, setChosen] = useState<string | null>(null);
  const [kind, setKind] = useState<JournalEntryKind | null>(null);
  const [words, setWords] = useState('');
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  const keptWords = useKeptWords('journal');
  const { busy, once } = useOneEntry();
  const handOver = useFormPhotos(photos);

  const worksiteId = chosen ?? worksites[0]?.id ?? null;
  // Today's page, as last read: closed, a note taken now is added as late — said before it is taken.
  const [closed, setClosed] = useState<string | null>(null);
  const accountId = user?.id ?? null;
  useEffect(() => {
    let live = true;
    if (accountId && worksiteId) {
      void readDay(accountId, worksiteId, dayOf(new Date(), 0)).then((kept) => live && setClosed(kept?.day.closedAt ? worksiteId : null));
    }
    return () => {
      live = false;
    };
  }, [accountId, worksiteId]);
  // The plan's tasks, read online: offline or unread, the note goes on the day.
  const plan = useQuery({
    queryKey: ['plan', accountId, worksiteId],
    queryFn: () => fetchPlan(worksiteId!),
    enabled: Boolean(accountId && worksiteId),
    networkMode: 'online',
    gcTime: 60_000,
  });
  const tasks = taskOptions(plan.data?.tasks ?? []);
  // Chosen for one worksite: another worksite's task is never sent with this one.
  const [task, setTask] = useState<{ worksiteId: string; id: string } | null>(null);
  const taskId = task && task.worksiteId === worksiteId && tasks.some((one) => one.id === task.id) ? task.id : null;
  const ready = worksiteId !== null && kind !== null && saysSomething(words) && !busy;

  async function addPhoto() {
    const [taken] = await takePhoto();
    if (!taken) {
      return;
    }
    try {
      const prepared = await prepare(taken);
      if (prepared) {
        setPhotos((current) => [...current, prepared]);
      }
    } catch {
      setSaid('journal.photoFailed');
    }
  }

  async function keep() {
    if (!worksiteId || !kind) {
      return;
    }
    setSaid(null);
    Keyboard.dismiss();
    await once(async (newKey) => {
      try {
        const now = new Date();
        await handOver(() =>
          queue.record(
            { key: newKey(), worksiteId, date: dayOf(now, 0), kind, text: words.trim(), taskId, notedAt: now.toISOString() },
            photos.map((photo) => photo.uri),
          ),
        );
        setPhotos([]);
        setWords('');
        setKind(null);
        setTask(null);
        setSaid('journal.kept');
      } catch (error) {
        // Refused as written, or the phone could not write it: not the same thing to tell.
        setSaid(error instanceof InvalidNote ? 'journal.errors.invalid' : 'journal.notKept');
      }
    });
  }

  if (worksites.length === 0) {
    return (
      <Screen>
        <AppText variant="muted">{t('journal.noWorksite')}</AppText>
      </Screen>
    );
  }
  return (
    <Screen edges={['bottom']}>
      <Waiting />
      <TasksDropped />
      <View style={styles.wrap}>
        {worksites.length > 1 && worksites.map((worksite, index) => <Chip key={worksite.id} on={worksite.id === worksiteId} label={worksiteLabels(worksites)[index]!} onPress={() => setChosen(worksite.id)} />)}
      </View>
      {closed !== null && closed === worksiteId && <AppText>{t('journal.closedLate')}</AppText>}
      <View style={styles.wrap} accessibilityLabel={t('journal.kind')}>
        {KINDS.map((one) => (
          <Chip key={one} on={one === kind} label={JOURNAL_ENTRY_KIND_LABELS[one][locale]} onPress={() => setKind(one)} />
        ))}
      </View>
      {worksiteId && tasks.length > 0 && (
        <View style={styles.wrap} accessibilityLabel={t('journal.task')}>
          <Chip on={taskId === null} label={t('journal.noTask')} onPress={() => setTask(null)} />
          {tasks.map((one) => (
            <Chip key={one.id} on={one.id === taskId} label={one.label} onPress={() => setTask({ worksiteId, id: one.id })} />
          ))}
        </View>
      )}
      <TextInput
        accessibilityLabel={t('journal.text')}
        placeholder={t('journal.textHint')}
        placeholderTextColor={colors.fgMuted}
        value={words}
        onChangeText={(value) => setWords(value.slice(0, JOURNAL_TEXT_MAX))}
        multiline
        style={[styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
      />
      <View style={styles.wrap}>
        {photos.map((photo, at) => (
          <View key={photo.uri} style={{ gap: 4 }}>
            <TakenPhoto photo={photo} style={styles.thumb} label={t('journal.photo', { number: at + 1 })} />
            <Button
              onPress={() => {
                discardFile(photo.uri);
                setPhotos((current) => current.filter((one) => one !== photo));
              }}
            >
              {t('journal.removePhoto')}
            </Button>
          </View>
        ))}
      </View>
      {photos.length < JOURNAL_PHOTOS_MAX && <Button onPress={() => void addPhoto()}>{t('journal.addPhoto')}</Button>}
      {/* Beside the button pressed: at the top of the screen, it would be out of sight. */}
      {said && <Said>{t(said === 'journal.kept' ? keptWords(said) : said)}</Said>}
      <Button variant="primary" onPress={() => void keep()} disabled={!ready}>
        {t('journal.submit')}
      </Button>
      {worksiteId && allows(Permission.JOURNAL_READ, worksiteId) && (
        <Button onPress={() => router.push({ pathname: '/journal-day', params: { worksiteId } })}>{t('journal.dayPage')}</Button>
      )}
    </Screen>
  );
}

/** Notes the API kept without their task — no longer in the plan: said until read. */
function TasksDropped() {
  const { t } = useI18n();
  const { tasksDropped, acknowledgeTasksDropped } = useJournalQueue();
  if (tasksDropped === 0) {
    return null;
  }
  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      <AppText>{t('journal.tasksDropped', { count: tasksDropped })}</AppText>
      <Button onPress={acknowledgeTasksDropped}>{t('journal.understood')}</Button>
    </Card>
  );
}

/** The notes on the phone not yet taken by the API: waiting, held for their photos, or refused. */
function Waiting() {
  const { t, locale } = useI18n();
  const keptWords = useKeptWords('journal');
  const colors = useColors();
  const { notes, discard, restart, retry, sendWithoutHeldPhotos } = useJournalQueue();
  if (notes.length === 0) {
    return null;
  }
  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      <AppText variant="title">{t('journal.waiting', { count: notes.length })}</AppText>
      {notes.map((note) => {
        const full = note.refused === STORAGE_FULL_NOTE;
        const holding = note.refused === undefined && held(note);
        // What goes when the person sends it as it is: said, never « without the photos » when some do.
        const remaining = note.photos.filter((photo) => !leftBehind(note, photo)).length;
        return (
          <View key={note.key} style={{ gap: 4 }}>
            <AppText numberOfLines={2}>
              {JOURNAL_ENTRY_KIND_LABELS[note.kind][locale]} · {note.text}
            </AppText>
            <AppText variant="small" style={note.refused || holding ? { color: colors.danger } : undefined}>
              {t(note.refused ?? (holding ? (remaining > 0 ? 'journal.heldSome' : 'journal.held') : keptWords('journal.keptNote')))}
            </AppText>
            <View style={styles.wrap}>
              {note.refused === 'journal.errors.clientIdTaken' && <Button onPress={() => restart(note.key)}>{t('journal.restart')}</Button>}
              {full && <Button onPress={() => retry(note.key)}>{t('storageFull.retry')}</Button>}
              {(holding || full) && <Button onPress={() => sendWithoutHeldPhotos(note.key)}>{remaining > 0 ? t('journal.sendWithRemaining', { count: remaining }) : t('journal.sendWithoutPhotos')}</Button>}
              <Button onPress={() => discard(note.key)}>{t('journal.discard')}</Button>
            </View>
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, minHeight: 120, textAlignVertical: 'top' },
  thumb: { width: 88, height: 88, borderRadius: radius.control },
});
