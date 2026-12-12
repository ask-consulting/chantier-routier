import { countedHseActions, HSE_LIMITS, HseEventKind, HseSeverity, Permission, type IHseChange, type IHseEvent } from '@chantia/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { momentLabel } from '@/features/activity/model/activity-text';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useAskBeforeLosing, useTypedForms, type SayTyped } from '@/shared/lib/use-ask-before-losing';
import { space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { useCancelHseEvent, useCloseHseEvent, useHseEvents } from '../queries';
import { useHseScope } from '../rights';
import { ActionRow } from './action-row';
import type { ActionTry } from '../model/action-try';
import { AddAction, type LastTry } from './add-action';
import { ReasonForm } from './reason-form';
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
  const scope = useHseScope(worksiteId);
  const events = useHseEvents(user?.id ?? '', worksiteId, scope);
  const [opened, setOpened] = useState<string | null>(null);
  const [typed, sayTyped] = useTypedForms();
  const askBeforeLosing = useAskBeforeLosing(typed, 'hse.leave');
  const notKnown = useNotKnown();

  if (notKnown) {
    return notKnown;
  }
  if (scope === null) {
    return (
      <Screen>
        <AppText>{t('hse.read.noAccess')}</AppText>
      </Screen>
    );
  }
  return (
    <Screen>
      {scope !== 'all' && <AppText variant="muted">{t('hse.read.ownOnly')}</AppText>}
      {events.data ? (
        events.data.length === 0 ? (
          <AppText>{t('hse.read.none')}</AppText>
        ) : (
          events.data.map((event) => (
            <EventRow
              key={event.id}
              event={event}
              open={opened === event.id}
              onToggle={() => askBeforeLosing(() => setOpened(opened === event.id ? null : event.id))}
              accountId={user?.id ?? ''}
              worksiteId={worksiteId}
              // Both, as the API asks (docs/36 §2.3): a correction sends back the whole report.
              manages={allows(Permission.HSE_MANAGE, worksiteId) && scope === 'all'}
              reads={scope === 'all'}
              onTyped={sayTyped}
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

function EventRow({ event, open, onToggle, accountId, worksiteId, manages, reads, onTyped }: { event: IHseEvent; open: boolean; onToggle(): void; accountId: string; worksiteId: string; manages: boolean; reads: boolean; onTyped: SayTyped }) {
  const { t, locale } = useI18n();
  const kind = t(`pending.detail.hse.${event.kind}`);
  // Here, not in the form: closed or folded after a lost answer, then opened again, the same action still goes under the same key.
  const lastAction = useState<ActionTry | null>(null);
  // The right gone, what was typed goes with it.
  if (!manages && lastAction[0]) {
    lastAction[1](null);
  }
  // Only the actions that count: one withdrawn stays readable, and is expected no more.
  const counted = countedHseActions(event);
  const left = counted.filter((action) => action.doneAt === null).length;
  // Nothing more is decided of a report cancelled, nor of one whose words are kept no more: the API refuses both.
  const standing = !event.cancelled && event.description !== null;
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
            <ActionRow key={action.id} action={action} event={event} manages={manages && standing} accountId={accountId} worksiteId={worksiteId} onTyped={onTyped} />
          ))}
          {!manages && standing && left > 0 && <AppText variant="muted">{t('hse.read.tellTheManager')}</AppText>}
          {/* hse:manage and hse:read on the worksite: a report not cancelled yet may be — never deleted. */}
          {/* Corrected only when read whole: what the reader did not see could not be sent back. */}
          {manages && standing && <Decide event={event} accountId={accountId} worksiteId={worksiteId} onTyped={onTyped} lastAction={lastAction} />}
        </View>
      )}
    </Card>
  );
}

/** What is decided of a report still standing: its actions first, then its closing, then putting right the report itself. */
function Decide({ event, accountId, worksiteId, onTyped, lastAction }: { event: IHseEvent; accountId: string; worksiteId: string; onTyped: SayTyped; lastAction: LastTry }) {
  const cancel = useCancelHseEvent(accountId, worksiteId, event.id);
  const close = useCloseHseEvent(accountId, worksiteId, event.id);
  // An accident with nothing to do, never closed: the API's own rule (`ICloseHseEvent`).
  const closable = event.kind === HseEventKind.ACCIDENT && event.closing === null && countedHseActions(event).length === 0;
  return (
    <>
      {event.actions.length < HSE_LIMITS.actionsMax && <AddAction event={event} accountId={accountId} worksiteId={worksiteId} onTyped={onTyped} lastTry={lastAction} />}
      {closable && <ReasonForm form="closeForm" write={close} onTyped={onTyped} />}
      {correctable(event) && <CorrectReport event={event} accountId={accountId} worksiteId={worksiteId} onTyped={onTyped} />}
      <ReasonForm form="cancelForm" write={cancel} onTyped={onTyped} />
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.sm },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
