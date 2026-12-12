import { HSE_LIMITS, Permission, SAFETY_TALK_TOPICS, type SafetyTalkTopic } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { formatDay } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useWorksites } from '@/features/worksites/queries';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { useKeptWords } from '@/shared/offline/not-kept';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { workerLabel, worksiteLabels } from '@/shared/lib/same-names';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AlikeNote } from '@/shared/ui/alike-note';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { talkDays } from '../model/occurred';
import { useHseQueue } from '../offline/queue-provider';
import { useHseTeam, useReadsRollCall } from '../team';
import { useNotKnown } from '@/features/session/ui/not-known';

/**
 * From the « + », no worksite given: the talk on the worksite chosen among
 * those under `hse:report` — straight on it when there is one alone.
 */
export function TalkFromPlus() {
  const { t } = useI18n();
  const { user } = useSession();
  const allows = useAllows();
  const list = useWorksites(user?.id ?? '');
  const worksites = (list.data?.value ?? []).filter((worksite) => allows(Permission.HSE_REPORT, worksite.id));
  const [chosen, setChosen] = useState<string | null>(null);
  const notKnown = useNotKnown(list);
  if (notKnown) {
    return notKnown;
  }
  const worksiteId = chosen ?? (worksites.length === 1 ? worksites[0]!.id : null);
  if (worksiteId) {
    // Several to choose from: another one, without going back.
    const others = worksites.length > 1 ? worksites : [];
    return <TalkScreen key={worksiteId} worksiteId={worksiteId} worksites={others} onWorksite={setChosen} />;
  }
  return (
    <Screen>
      <AppText>{t(worksites.length === 0 ? 'hse.talk.noWorksite' : 'hse.talk.chooseWorksite')}</AppText>
      <View style={styles.chips}>
        {worksites.map((worksite, index) => (
          <Chip key={worksite.id} on={false} label={worksiteLabels(worksites)[index]!} onPress={() => setChosen(worksite.id)} />
        ))}
      </View>
    </Screen>
  );
}

/**
 * The day's safety talk (docs/36 §3), on one screen: the topic, the list
 * ticked, « Enregistrer ». Those marked present on the chosen day come ticked;
 * a worker of the worksite not marked may be added. The roll call is only
 * read — briefly, nothing written — and the queue keeps the ids alone.
 */
export function TalkScreen({
  worksiteId,
  worksites = [],
  onWorksite,
}: {
  worksiteId: string;
  /** From the « + », with several: the worksites to switch to — the screen starts again on the one chosen. */
  worksites?: readonly { id: string; name: string; code: string }[];
  onWorksite?: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const words = useKeptWords('hse');
  const colors = useColors();
  const { user } = useSession();
  const allows = useAllows();
  const queue = useHseQueue();
  const days = talkDays(new Date());
  const [day, setDay] = useState(days[0]!);
  const [topic, setTopic] = useState<SafetyTalkTopic | 'other' | null>(null);
  const [own, setOwn] = useState('');
  const [notes, setNotes] = useState('');
  /** Ticked or unticked by hand; the rest follow the roll call. */
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { busy, once } = useOneEntry();
  const reports = allows(Permission.HSE_REPORT, worksiteId);
  // Without hse:report — a deep link — nothing is asked of the API.
  const team = useHseTeam(user?.id ?? '', worksiteId, day, reports);
  const readsRollCall = useReadsRollCall(worksiteId);
  const pending = queue.talks.filter((talk) => talk.worksiteId === worksiteId);
  const notKnown = useNotKnown();

  if (notKnown) {
    return notKnown;
  }
  if (!reports) {
    return (
      <Screen>
        <AppText>{t('hse.talk.noAccess')}</AppText>
      </Screen>
    );
  }
  const ticked = (workerId: string, present: boolean | null) => changed[workerId] ?? present === true;
  const participants = (team.data ?? []).filter((one) => ticked(one.workerId, one.present)).map((one) => one.workerId);
  const field = [styles.field, { borderColor: colors.border, color: colors.fg }];

  const save = async () => {
    const text = own.trim();
    const said = topic === 'other' ? (text ? { text } : null) : topic ? { code: topic } : null;
    if (!said) {
      setProblem('hse.talk.problem.topic');
    } else if (participants.length === 0 || participants.length > HSE_LIMITS.talkParticipantsMax) {
      setProblem('hse.talk.problem.participants');
    } else {
      setProblem(null);
      await once(async () => {
        await queue.talk({ worksiteId, date: day, topic: said, participants, ...(notes.trim() ? { notes: notes.trim() } : {}) });
        setDone(true);
      });
    }
  };

  if (done) {
    return (
      <Screen>
        <AppText>{t(words('hse.talk.kept'))}</AppText>
      </Screen>
    );
  }
  return (
    <Screen>
      <AppText variant="title">{t('hse.talk.title')}</AppText>
      {worksites.length > 0 && (
        <View style={styles.chips}>
          {worksites.map((worksite, index) => (
            <Chip key={worksite.id} on={worksite.id === worksiteId} label={worksiteLabels(worksites)[index]!} onPress={() => worksite.id !== worksiteId && onWorksite?.(worksite.id)} />
          ))}
        </View>
      )}
      <View style={styles.chips}>
        {days.map((one) => (
          <Chip
            key={one}
            on={day === one}
            label={formatDay(one, locale)}
            onPress={() => {
              // Another day, another roll call: the ticks start again from it.
              if (one !== day) {
                setDay(one);
                setChanged({});
              }
            }}
          />
        ))}
      </View>
      <AppText style={styles.label}>{t('hse.talk.topic')}</AppText>
      <View style={styles.chips}>
        {SAFETY_TALK_TOPICS.map((code) => (
          <Chip key={code} on={topic === code} label={t(`hse.talk.topics.${code}`)} onPress={() => setTopic(code)} />
        ))}
        <Chip on={topic === 'other'} label={t('hse.talk.otherTopic')} onPress={() => setTopic('other')} />
      </View>
      {topic === 'other' && <TextInput accessibilityLabel={t('hse.talk.ownTopic')} placeholder={t('hse.talk.ownTopic')} placeholderTextColor={colors.fgSubtle} value={own} onChangeText={setOwn} maxLength={HSE_LIMITS.talkTopicTextMax} style={field} />}
      <AppText style={styles.label}>{t('hse.talk.who', { count: participants.length })}</AppText>
      {team.data ? (
        team.data.length === 0 ? (
          <AppText variant="muted">{t('hse.talk.teamEmpty')}</AppText>
        ) : (
          <View style={styles.chips}>
            {team.data.map((one) => (
              <Chip key={one.workerId} on={ticked(one.workerId, one.present)} label={workerLabel(one.workerName, one, t)} onPress={() => setChanged({ ...changed, [one.workerId]: !ticked(one.workerId, one.present) })} />
            ))}
          </View>
        )
      ) : (
        <AppText variant="muted">{t(!readsRollCall ? 'hse.talk.teamNotAllowed' : team.isError ? 'hse.talk.teamUnreadable' : 'hse.talk.teamLoading')}</AppText>
      )}
      {team.data && <AlikeNote of={team.data} />}
      <TextInput accessibilityLabel={t('hse.talk.notes')} placeholder={t('hse.talk.notes')} placeholderTextColor={colors.fgSubtle} value={notes} onChangeText={setNotes} maxLength={HSE_LIMITS.talkNotesMax} multiline style={field} />
      {problem && <AppText style={{ color: colors.dangerOnSubtle }}>{t(problem)}</AppText>}
      <Button variant="primary" onPress={() => void save()} disabled={busy}>
        {t('hse.talk.save')}
      </Button>
      {pending.length > 0 && (
        <Card style={{ padding: space.lg, gap: space.sm }}>
          {pending.map((talk) => (
            <View key={talk.key} style={{ gap: space.xs }}>
              <AppText>{t('hse.talk.pending', { day: formatDay(talk.date, locale), count: talk.participants.length })}</AppText>
              <AppText variant="muted">{talk.refused ? t(talk.refused) : t('hse.form.waiting')}</AppText>
              {talk.refused === 'hse.refused.requestIdTaken' && <Button onPress={() => void queue.restart(talk.key)}>{t('hse.form.restart')}</Button>}
              {talk.refused && <Button onPress={() => queue.discard(talk.key)}>{t('hse.form.discard')}</Button>}
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  label: { fontWeight: '700' },
  field: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.md, minHeight: 44 },
});
