import { HSE_LIMITS, hseActionProblems, siteToday, type ICreateHseAction, type IHseEvent } from '@chantia/shared';
import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { dayLabel } from '@/features/activity/model/activity-text';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { underThisSession } from '@/shared/api/http-client';
import { dayOf } from '@/shared/lib/site-day';
import { useMounted } from '@/shared/lib/use-mounted';
import { useSayTyped, type SayTyped } from '@/shared/lib/use-ask-before-losing';
import { radius, space, text as sizes } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Chip } from '@/shared/ui/kit';
import { alreadyThere, sameAction, type ActionTry } from '../model/action-try';
import { BY_CODE, refusalKey, refused, refusedField } from '../model/refusal';
import { useAddHseAction, useHseOwners, useRereadHseEvents } from '../queries';

/** For when: a few days ahead, no calendar to open with gloves on. */
const DUE = [
  ['today', 0],
  ['tomorrow', 1],
  ['inThreeDays', 3],
  ['inAWeek', 7],
  ['inTwoWeeks', 14],
] as const;

/**
 * An action decided after a report (docs/36 §2.2), under `hse:manage` and
 * `hse:read`: what, who — one of `GET …/owners`, by name — and for when.
 * Online only, nothing kept: refused or cut, what is typed stays here.
 *
 * Sent with no answer, the same content goes again under the same key, and is
 * never recorded twice. Changed meanwhile, the report is read again first: the
 * first one may be there already, and is said so before another is added.
 */
export function AddAction({ event, accountId, worksiteId, onTyped }: { event: IHseEvent; accountId: string; worksiteId: string; onTyped: SayTyped }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return open ? (
    <ActionForm event={event} accountId={accountId} worksiteId={worksiteId} onTyped={onTyped} onClose={() => setOpen(false)} />
  ) : (
    <Button onPress={() => setOpen(true)}>{t('hse.actionForm.open')}</Button>
  );
}

function ActionForm({ event, accountId, worksiteId, onTyped, onClose }: { event: IHseEvent; accountId: string; worksiteId: string; onTyped: SayTyped; onClose: () => void }) {
  const { t, locale } = useI18n();
  const colors = useColors();
  const owners = useHseOwners(accountId, worksiteId);
  const add = useAddHseAction(accountId, worksiteId, event.id);
  const reread = useRereadHseEvents(accountId, worksiteId);
  const [text, setText] = useState('');
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [last, setLast] = useState<ActionTry | null>(null);
  const [sending, setSending] = useState(false);
  // Two taps in one frame: the state is not there yet, this is.
  const busy = useRef(false);
  const mounted = useMounted();
  useSayTyped(text.trim() !== '' || ownerId !== null || dueOn !== null, onTyped);

  const send = async () => {
    const content: Omit<ICreateHseAction, 'requestId'> = { text: text.trim(), ownerId, dueOn };
    const wrong = hseActionProblems(content, siteToday(new Date()))[0];
    if (wrong) {
      setProblem(BY_CODE[wrong.code] ?? 'hse.invalid');
      return;
    }
    const session = underThisSession();
    let attempt = last;
    if (attempt && !sameAction(attempt.content, content)) {
      const now = await reread().catch(() => null);
      // Left, or its right gone, while the report was read: nothing goes any more.
      if (!mounted.current) {
        return;
      }
      if (!now) {
        setProblem('hse.actionForm.rereadFirst');
        return;
      }
      setLast(null);
      if (alreadyThere(attempt, now.find((one) => one.id === event.id))) {
        setProblem('hse.actionForm.firstThere');
        return;
      }
      attempt = null;
    }
    const again = attempt !== null;
    attempt ??= { requestId: randomUUID(), content, known: event.actions.map((action) => action.id) };
    setLast(attempt);
    try {
      await add.mutateAsync({ action: { requestId: attempt.requestId, ...content }, session });
      onClose();
    } catch (error) {
      // Refused on the second sending: that says nothing of the first, which may be recorded.
      if (refused(error) && !again) {
        setLast(null);
      }
      if (refusedField(error) === 'ownerId') {
        // Gone from the worksite in between: chosen again, from the list read again.
        setOwnerId(null);
        void owners.refetch();
      }
      // No answer: the same content goes again under the same key — its own words.
      setProblem(refused(error) ? refusalKey(error, 'actionForm') : 'hse.actionForm.noAnswer');
    }
  };
  const press = async () => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    setSending(true);
    setProblem(null);
    await send();
    busy.current = false;
    setSending(false);
  };

  return (
    <View style={{ gap: space.sm }}>
      <TextInput
        value={text}
        onChangeText={setText}
        editable={!sending}
        multiline
        maxLength={HSE_LIMITS.actionTextMax}
        accessibilityLabel={t('hse.actionForm.text')}
        placeholder={t('hse.actionForm.text')}
        placeholderTextColor={colors.fgSubtle}
        style={[styles.field, { borderColor: colors.border, color: colors.fg, backgroundColor: colors.surfaceRaised }]}
      />
      <AppText variant="muted">{t('hse.actionForm.owner')}</AppText>
      {owners.data ? (
        <View accessibilityRole="radiogroup" style={styles.wrap}>
          <Chip on={ownerId === null} label={t('hse.actionForm.ownerNone')} disabled={sending} onPress={() => setOwnerId(null)} />
          {owners.data.map((owner) => (
            <Chip key={owner.id} on={ownerId === owner.id} label={`\u2068${owner.label}\u2069`} disabled={sending} onPress={() => setOwnerId(owner.id)} />
          ))}
        </View>
      ) : (
        <AppText variant="muted">{t(owners.isError ? 'hse.actionForm.ownersUnreadable' : 'hse.actionForm.ownersLoading')}</AppText>
      )}
      {ownerId !== null && <AppText variant="small">{t('hse.actionForm.notTold')}</AppText>}
      <AppText variant="muted">{t('hse.actionForm.dueOn')}</AppText>
      <View accessibilityRole="radiogroup" style={styles.wrap}>
        <Chip on={dueOn === null} label={t('hse.actionForm.due.none')} disabled={sending} onPress={() => setDueOn(null)} />
        {DUE.map(([label, ahead]) => {
          const day = dayOf(new Date(), -ahead);
          return <Chip key={label} on={dueOn === day} label={t(`hse.actionForm.due.${label}`)} disabled={sending} onPress={() => setDueOn(day)} />;
        })}
      </View>
      {dueOn !== null && <AppText variant="small">{t('hse.read.actionDue', { date: dayLabel(dueOn, locale) })}</AppText>}
      {problem && (
        <View accessibilityRole="alert">
          <AppText style={{ color: colors.danger }}>{t(problem, { max: HSE_LIMITS.actionsMax })}</AppText>
        </View>
      )}
      <Button variant="primary" onPress={() => void press()} disabled={sending}>
        {t('hse.actionForm.send')}
      </Button>
      <Button onPress={onClose} disabled={sending}>
        {t('hse.actionForm.close')}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: sizes.md, minHeight: 72 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
