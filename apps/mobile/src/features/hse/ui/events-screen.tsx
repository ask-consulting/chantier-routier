import { HseEventKind, HseSeverity, Permission, type IHseAction, type IHseChange, type IHseEvent } from '@chantia/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { dayLabel, momentLabel } from '@/features/activity/model/activity-text';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Screen } from '@/shared/ui/kit';
import { useHseEvents } from '../queries';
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
          events.data.map((event) => <EventRow key={event.id} event={event} open={opened === event.id} onToggle={() => setOpened(opened === event.id ? null : event.id)} />)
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

function EventRow({ event, open, onToggle }: { event: IHseEvent; open: boolean; onToggle(): void }) {
  const { t, locale } = useI18n();
  const kind = t(`pending.detail.hse.${event.kind}`);
  const state = t(event.cancelled ? 'hse.read.cancelled' : `hse.read.state.${event.state}`);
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
          {event.closing && <AppText variant="muted">{t('hse.read.closedOn', { date: momentLabel(event.closing.at, locale), reason: reason(event.closing) })}</AppText>}
          {event.actions.length > 0 && <AppText variant="muted">{t('hse.read.actions', { done: event.actions.filter((action) => action.doneAt !== null).length, total: event.actions.length })}</AppText>}
          {event.actions.map((action) => (
            <ActionRow key={action.id} action={action} />
          ))}
        </View>
      )}
    </Card>
  );
}

/**
 * One action decided after the report, read only (docs/36 §2.2): what, who by
 * the directory's name, for when, done or not. Its text emptied by the
 * anonymisation is said so; no owner — nobody yet, or an account gone — is
 * left out, as on the web: not withheld, just not there.
 */
function ActionRow({ action }: { action: IHseAction }) {
  const { t, locale } = useI18n();
  const done = action.doneAt !== null;
  return (
    <View style={styles.action}>
      <Badge tone={done ? 'success' : 'neutral'}>{t(done ? 'hse.read.actionDone' : 'hse.read.actionOpen')}</Badge>
      <View style={{ flexShrink: 1, gap: 2 }}>
        <AppText>{action.text === null ? t('hse.read.anonymised') : action.text}</AppText>
        {action.ownerLabel !== null && <AppText variant="muted">{t('hse.read.actionOwner', { name: isolate(action.ownerLabel) })}</AppText>}
        {action.dueOn !== null && <AppText variant="muted">{t('hse.read.actionDue', { date: dayLabel(action.dueOn, locale) })}</AppText>}
        {action.doneAt !== null && (
          <AppText variant="muted">
            {action.doneByLabel === null
              ? t('hse.read.actionDoneOn', { date: momentLabel(action.doneAt, locale) })
              : t('hse.read.actionDoneBy', { name: isolate(action.doneByLabel), date: momentLabel(action.doneAt, locale) })}
          </AppText>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  action: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  card: { padding: space.lg, gap: space.sm },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
