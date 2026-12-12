import { countedHseActions, HSE_LIMITS, HseEventKind, HseSeverity, Permission, type IHseAction, type IHseChange, type IHseEvent } from '@chantia/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { dayLabel, momentLabel } from '@/features/activity/model/activity-text';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { refusalKey } from '../model/refusal';
import { useCancelHseEvent, useHseEvents } from '../queries';
import { CorrectReport, correctable } from './correct-report';
import { EventPhoto } from './event-photo';
import { useNotKnown } from '@/features/session/ui/not-known';

const SEVERITIES: readonly string[] = Object.values(HseSeverity);

/** A name or a text from the API, isolated: it never turns the sentence around it. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * The worksite's safety reports (docs/36 §5), read online, kept nowhere. What
 * the API withholds — without `hse:read`: the victims, the photos, the
 * reasons — is said « réservé », never left blank, never guessed.
 */
export function EventsScreen({ worksiteId }: { worksiteId: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  const allows = useAllows();
  const may = allows(Permission.HSE_READ, worksiteId) || allows(Permission.HSE_REPORT, worksiteId);
  const events = useHseEvents(user?.id ?? '', worksiteId, may);
  const [opened, setOpened] = useState<string | null>(null);
  const notKnown = useNotKnown();

  if (notKnown) {
    return notKnown;
  }
  if (!may) {
    return (
      <Screen>
        <AppText>{t('hse.read.noAccess')}</AppText>
      </Screen>
    );
  }
  return (
    <Screen>
      {!allows(Permission.HSE_READ, worksiteId) && <AppText variant="muted">{t('hse.read.ownOnly')}</AppText>}
      {events.data ? (
        events.data.length === 0 ? (
          <AppText>{t('hse.read.none')}</AppText>
        ) : (
          events.data.map((event) => (
            <EventRow
              key={event.id}
              event={event}
              open={opened === event.id}
              onToggle={() => setOpened(opened === event.id ? null : event.id)}
              accountId={user?.id ?? ''}
              worksiteId={worksiteId}
              // Both, as the API asks (docs/36 §2.3): a correction sends back the whole report.
              manages={allows(Permission.HSE_MANAGE, worksiteId) && allows(Permission.HSE_READ, worksiteId)}
              reads={allows(Permission.HSE_READ, worksiteId)}
            />
          ))
        )
      ) : events.isError ? (
        <View style={{ gap: space.sm }}>
          <AppText>{t('hse.read.failed')}</AppText>
          <Button onPress={() => void events.refetch()}>{t('hse.read.again')}</Button>
        </View>
      ) : (
        <AppText variant="muted">{t('hse.read.loading')}</AppText>
      )}
    </Screen>
  );
}

function EventRow({ event, open, onToggle, accountId, worksiteId, manages, reads }: { event: IHseEvent; open: boolean; onToggle(): void; accountId: string; worksiteId: string; manages: boolean; reads: boolean }) {
  const { t, locale } = useI18n();
  const kind = t(`pending.detail.hse.${event.kind}`);
  // Only the actions that count: one withdrawn stays readable, and is expected no more.
  const counted = countedHseActions(event);
  const left = counted.filter((action) => action.doneAt === null).length;
  // Open with nothing decided yet — an accident waiting for its actions or its closing: not « actions under way ».
  const state = t(event.cancelled ? 'hse.read.cancelled' : event.state === 'open' && counted.length === 0 ? 'hse.read.state.undecided' : `hse.read.state.${event.state}`);
  const reason = (change: IHseChange) => (change.reason === null ? t('hse.read.reserved') : isolate(change.reason));
  return (
    <Card style={styles.card}>
      <Pressable accessibilityRole="button" accessibilityLabel={[kind, momentLabel(event.occurredAt, locale), state].join(t('hse.read.separator'))} accessibilityState={{ expanded: open }} onPress={onToggle} style={styles.head}>
        <Badge tone={event.kind === HseEventKind.ACCIDENT ? 'danger' : 'signal'}>{t(`pending.detail.hse.${event.kind}`)}</Badge>
        <AppText style={{ fontWeight: '700' }}>{momentLabel(event.occurredAt, locale)}</AppText>
        {/* A severity this phone does not know yet: no badge, never a raw code. */}
        {event.severity && SEVERITIES.includes(event.severity) && <Badge>{t(`hse.severity.${event.severity}`)}</Badge>}
        <Badge tone={event.cancelled ? 'neutral' : event.state === 'open' ? 'info' : 'success'}>{state}</Badge>
      </Pressable>
      {open && (
        <View style={{ gap: space.xs }}>
          <AppText>{event.description === null ? t('hse.read.anonymised') : event.description}</AppText>
          {event.place !== null && <AppText variant="muted">{t('hse.read.place', { place: isolate(event.place) })}</AppText>}
          {/* Withheld without hse:read: said so, never an empty list. */}
          {event.kind === HseEventKind.ACCIDENT && (
            <AppText>{t('hse.read.victims', { names: event.victims === null ? t('hse.read.reserved') : event.victims.map((victim) => isolate(victim.name)).join(t('hse.read.separator')) })}</AppText>
          )}
          {event.immediateActions !== null && <AppText>{t('hse.read.immediateActions', { text: isolate(event.immediateActions) })}</AppText>}
          {event.photoCount > 0 && <AppText variant="muted">{t(event.photos === null ? 'hse.read.photosReserved' : 'hse.read.photos', { count: event.photoCount })}</AppText>}
          {/* The right asked again here: a list read before it fell still holds the photos' ids. */}
          {reads && event.photos?.map((photo, index) => <EventPhoto key={photo.id} worksiteId={worksiteId} eventId={event.id} fileId={photo.id} number={index + 1} />)}
          <AppText variant="muted">
            {event.reportedByLabel === null
              ? t('hse.read.reportedNoAuthor', { date: momentLabel(event.reportedAt, locale) })
              : t('hse.read.reportedBy', { name: isolate(event.reportedByLabel), date: momentLabel(event.reportedAt, locale) })}
          </AppText>
          {event.corrections.map((change, index) => (
            // Two corrections may share an instant: the place in the list keeps each its own.
            <AppText key={`${change.at}-${index}`} variant="muted">
              {t('hse.read.corrected', { date: momentLabel(change.at, locale), reason: reason(change) })}
            </AppText>
          ))}
          {event.cancelled && <AppText variant="muted">{t('hse.read.cancelledOn', { date: momentLabel(event.cancelled.at, locale), reason: reason(event.cancelled) })}</AppText>}
          {event.closing && <AppText variant="muted">{t(counted.length > 0 ? 'hse.read.closedThenReopened' : 'hse.read.closedOn', { date: momentLabel(event.closing.at, locale), reason: reason(event.closing) })}</AppText>}
          {counted.length > 0 && <AppText variant="muted">{t('hse.read.actions', { done: counted.length - left, total: counted.length })}</AppText>}
          {event.actions.map((action) => (
            <ActionRow key={action.id} action={action} anonymised={event.description === null} />
          ))}
          {!manages && !event.cancelled && left > 0 && <AppText variant="muted">{t('hse.read.tellTheManager')}</AppText>}
          {/* hse:manage and hse:read on the worksite: a report not cancelled yet may be — never deleted. */}
          {/* Corrected only when read whole: what the reader did not see could not be sent back. */}
          {manages && correctable(event) && <CorrectReport event={event} accountId={accountId} worksiteId={worksiteId} />}
          {manages && !event.cancelled && <CancelReport accountId={accountId} worksiteId={worksiteId} eventId={event.id} />}
        </View>
      )}
    </Card>
  );
}

/**
 * Cancelling a report, under `hse:manage` (docs/36 §5): said why, sent online
 * — nothing waits on the phone. The report stays readable, marked cancelled.
 */
function CancelReport({ accountId, worksiteId, eventId }: { accountId: string; worksiteId: string; eventId: string }) {
  const { t } = useI18n();
  const colors = useColors();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const cancel = useCancelHseEvent(accountId, worksiteId, eventId);
  if (!asking) {
    return <Button onPress={() => setAsking(true)}>{t('hse.cancelForm.open')}</Button>;
  }
  const send = () => {
    if (reason.trim() === '') {
      setProblem('hse.reasonRequired');
      return;
    }
    setProblem(null);
    cancel.mutate(
      { reason: reason.trim() },
      // 409: cancelled or changed by another in between — the list, read again, shows how it stands.
      { onError: (error) => setProblem(refusalKey(error, 'cancelForm')) },
    );
  };
  return (
    <View style={{ gap: space.sm }}>
      <AppText variant="muted">{t('hse.cancelForm.explain')}</AppText>
      <TextInput
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={HSE_LIMITS.reasonMax}
        accessibilityLabel={t('hse.cancelForm.reason')}
        placeholder={t('hse.cancelForm.reason')}
        placeholderTextColor={colors.fgSubtle}
        style={[styles.field, { borderColor: colors.border, color: colors.fg, backgroundColor: colors.surfaceRaised }]}
      />
      {problem && (
        <View accessibilityRole="alert">
          <AppText style={{ color: colors.danger }}>{t(problem)}</AppText>
        </View>
      )}
      <Button variant="primary" onPress={() => (cancel.isPending ? undefined : send())}>
        {t('hse.cancelForm.confirm')}
      </Button>
      <Button onPress={() => setAsking(false)}>{t('hse.cancelForm.keep')}</Button>
    </View>
  );
}

/**
 * One action decided after the report, read only (docs/36 §2.2): what, who by
 * the directory's name, for when, done, withdrawn or neither. No text: emptied
 * with the whole report by the anonymisation, or withheld without `hse:read`
 * — each said as it is; no owner — nobody yet, or an account gone — is
 * left out, as on the web: not withheld, just not there.
 */
function ActionRow({ action, anonymised }: { action: IHseAction; anonymised: boolean }) {
  const { t, locale } = useI18n();
  const done = action.doneAt !== null;
  const withdrawn = action.withdrawn ?? null;
  return (
    <View style={styles.action}>
      <Badge tone={done ? 'success' : 'neutral'}>{t(withdrawn ? 'hse.read.actionWithdrawn' : done ? 'hse.read.actionDone' : 'hse.read.actionOpen')}</Badge>
      <View style={{ flexShrink: 1, gap: 2 }}>
        <AppText>{action.text ?? t(anonymised ? 'hse.read.anonymised' : 'hse.read.actionWithheld')}</AppText>
        {action.ownerLabel !== null && <AppText variant="muted">{t('hse.read.actionOwner', { name: isolate(action.ownerLabel) })}</AppText>}
        {action.dueOn !== null && <AppText variant="muted">{t('hse.read.actionDue', { date: dayLabel(action.dueOn, locale) })}</AppText>}
        {action.doneAt !== null && (
          <AppText variant="muted">
            {action.doneByLabel === null
              ? t('hse.read.actionDoneOn', { date: momentLabel(action.doneAt, locale) })
              : t('hse.read.actionDoneBy', { name: isolate(action.doneByLabel), date: momentLabel(action.doneAt, locale) })}
          </AppText>
        )}
        {withdrawn && (
          <AppText variant="muted">
            {t('hse.read.actionWithdrawnOn', { date: momentLabel(withdrawn.at, locale), reason: withdrawn.reason === null ? t('hse.read.reserved') : isolate(withdrawn.reason) })}
          </AppText>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, minHeight: 72 },
  action: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  card: { padding: space.lg, gap: space.sm },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
