import { ApiError, Locale, Permission, type IJournalDay } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { Square, SquareCheck } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useAccessKnown, useAllowedNow, useAllows } from '@/features/session/use-permission';
import { useWorksite } from '@/features/worksites/queries';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, text as sizes } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { fetchJournalDay } from '../api';
import { formatDay } from '../model/day';
import { reportFacts, reportNotes, reportText } from '../model/report';

/** The page is read under the first; whoever only reads it — an outside guest — sends nothing in the company's name. */
const NEEDED = [Permission.JOURNAL_READ, Permission.JOURNAL_WRITE] as const;
/** Longer than any day's: a bound for the field, not for the person. */
const TEXT_MAX = 4_000;

/**
 * The day's report (docs/38): a short text made from the day's page, read
 * over, changed, then handed to the phone's own share sheet. It leaves the
 * company, so nothing is ticked beforehand and nothing goes without a gesture.
 * Online only; nothing of it is kept, and leaving the screen loses it.
 */
export function DayReportScreen({ worksiteId, date }: { worksiteId: string; date: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const access = useAccessKnown();
  const allows = useAllows();
  const allowed = NEEDED.every((permission) => allows(permission, worksiteId));
  const worksite = useWorksite(accountId, worksiteId).data?.value ?? null;
  // Read when the screen opens, never again under what is being written — and gone from memory with it.
  const day = useQuery({
    queryKey: ['journal', accountId, worksiteId, date, 'report'],
    queryFn: () => fetchJournalDay(worksiteId, date),
    enabled: accountId !== '' && allowed,
    networkMode: 'online',
    staleTime: Infinity,
    gcTime: 0,
  });
  const refused = day.error instanceof ApiError && (day.error.status === 403 || day.error.status === 404);

  if (access.state === 'known' && (!allowed || refused)) {
    return (
      <Screen edges={['bottom']}>
        <AppText>{t('dayReport.notAllowed')}</AppText>
      </Screen>
    );
  }
  if (!day.data || !worksite) {
    const failed = access.state === 'failed' || day.isError || day.fetchStatus === 'paused';
    return (
      <Screen edges={['bottom']}>
        <AppText variant="muted">{t(failed ? 'dayReport.loadError' : 'journal.loading')}</AppText>
        {failed && (
          <Button
            onPress={() => {
              access.retry();
              void day.refetch();
            }}
          >
            {t('dayReport.again')}
          </Button>
        )}
      </Screen>
    );
  }
  // Another account, worksite or day: nothing written before stays.
  return <Report key={`${accountId}/${worksiteId}/${date}`} worksiteId={worksiteId} worksite={worksite.name} day={day.data} />;
}

interface Choice {
  ticked: readonly string[];
  language: Locale;
}

function Report({ worksiteId, worksite, day }: { worksiteId: string; worksite: string; day: IJournalDay }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const online = useOnline();
  const allowedNow = useAllowedNow();
  const [choice, setChoice] = useState<Choice>({ ticked: [], language: locale });
  /** The text as the person changed it; null while it is the one made here. */
  const [own, setOwn] = useState<string | null>(null);
  /** A choice that would make the text again, over the person's own words: asked first. */
  const [asked, setAsked] = useState<Choice | null>(null);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Left while the rights are read: no sheet opens over another screen.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const facts = reportFacts(day, worksite);
  const notes = reportNotes(day);
  const made = ({ ticked, language }: Choice) => reportText(facts, notes.filter((note) => ticked.includes(note.id)), language);
  const written = own ?? made(choice);

  const choose = (next: Choice) => {
    if (own === null) {
      setChoice(next);
    } else {
      setAsked(next);
    }
  };

  const share = async () => {
    setError(null);
    setSharing(true);
    try {
      // Nothing checks after this: the rights are read again now, not those known when the screen opened.
      const allowed = (await allowedNow(NEEDED, worksiteId)) && here.current;
      if (allowed) {
        await Share.share({ message: written });
      }
    } catch {
      // Neither the text nor the error is written anywhere.
      if (here.current) {
        setError('dayReport.shareFailed');
      }
    } finally {
      if (here.current) {
        setSharing(false);
      }
    }
  };

  return (
    <Screen edges={['bottom']}>
      <AppText variant="title">{formatDay(day.date, locale)}</AppText>
      <Card style={styles.card}>
        <AppText variant="title">{t('dayReport.language')}</AppText>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('dayReport.language')} style={styles.wrap}>
          {[Locale.FRENCH, Locale.ARABIC].map((language) => (
            <Chip key={language} on={choice.language === language} label={t(`dayReport.languages.${language}`)} onPress={() => language !== choice.language && choose({ ...choice, language })} />
          ))}
        </View>
        <AppText variant="title">{t('dayReport.notes')}</AppText>
        {notes.length === 0 ? (
          <AppText variant="muted">{t('dayReport.noNotes')}</AppText>
        ) : (
          notes.map((note) => {
            const on = choice.ticked.includes(note.id);
            return (
              <Pressable
                key={note.id}
                accessibilityRole="checkbox"
                accessibilityLabel={note.text}
                accessibilityState={{ checked: on }}
                onPress={() => choose({ ...choice, ticked: on ? choice.ticked.filter((id) => id !== note.id) : [...choice.ticked, note.id] })}
                style={styles.note}
              >
                {on ? <SquareCheck size={22} color={colors.primary} /> : <Square size={22} color={colors.fgMuted} />}
                <View style={{ flex: 1 }}>
                  <AppText>{note.text}</AppText>
                  {note.corrected && <AppText variant="small">{t('dayReport.corrected')}</AppText>}
                </View>
              </Pressable>
            );
          })
        )}
        {facts.present === null && <AppText variant="small">{t('dayReport.attendanceOpen')}</AppText>}
      </Card>

      {asked && (
        <View accessibilityRole="alert" style={[styles.box, { backgroundColor: colors.signalSubtle }]}>
          <AppText style={{ color: colors.signalOnSubtle }}>{t('dayReport.rewrite')}</AppText>
          <View style={styles.wrap}>
            <Button
              onPress={() => {
                setChoice(asked);
                setOwn(null);
                setAsked(null);
              }}
            >
              {t('dayReport.rewriteYes')}
            </Button>
            <Button onPress={() => setAsked(null)}>{t('dayReport.rewriteNo')}</Button>
          </View>
        </View>
      )}

      {/* Its words are not for the keyboard to learn nor the phone to fill in: as far as React Native lets one ask. */}
      <TextInput
        value={written}
        onChangeText={setOwn}
        multiline
        scrollEnabled={false}
        maxLength={TEXT_MAX}
        accessibilityLabel={t('dayReport.text.label')}
        autoComplete="off"
        autoCorrect={false}
        spellCheck={false}
        importantForAutofill="no"
        style={[styles.text, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }]}
      />

      {/* Beside the button, always: the app cannot tell a name or an amount written by hand. */}
      <AppText style={{ fontWeight: '600' }}>{t('dayReport.warning')}</AppText>
      {error && (
        <View accessibilityRole="alert">
          <AppText style={{ color: colors.danger }}>{t(error)}</AppText>
        </View>
      )}
      {!online && <AppText variant="muted">{t('dayReport.offline')}</AppText>}
      <Button variant="primary" disabled={!online || sharing || written.trim() === ''} onPress={() => void share()}>
        {t('dayReport.share')}
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, minHeight: 44, paddingVertical: space.xs },
  box: { padding: space.md, borderRadius: radius.control, gap: space.sm },
  text: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: sizes.md, minHeight: 200, textAlignVertical: 'top' },
});
