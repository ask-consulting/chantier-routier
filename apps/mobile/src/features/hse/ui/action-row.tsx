import type { IHseAction, IHseEvent } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayLabel, momentLabel } from '@/features/activity/model/activity-text';
import { useI18n } from '@/shared/i18n/i18n-provider';
import type { SayTyped } from '@/shared/lib/use-ask-before-losing';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Badge, Button } from '@/shared/ui/kit';
import { refusalKey } from '../model/refusal';
import { useHseActionDone, useWithdrawHseAction } from '../queries';
import { ReasonForm } from './reason-form';

/** A name or a text from the API, isolated: it never turns the sentence around it. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * One action decided after the report (docs/36 §2.2): what, who by
 * the directory's name, for when, done, withdrawn or neither. No text: emptied
 * with the whole report by the anonymisation, or withheld without `hse:read`
 * — each said as it is; no owner — nobody yet, or an account gone — is
 * left out, as on the web: not withheld, just not there.
 */
export function ActionRow({ action, event, manages, accountId, worksiteId, onTyped }: { action: IHseAction; event: IHseEvent; manages: boolean; accountId: string; worksiteId: string; onTyped: SayTyped }) {
  const { t, locale } = useI18n();
  const done = action.doneAt !== null;
  const withdrawn = action.withdrawn ?? null;
  return (
    <View style={styles.action}>
      <Badge tone={done ? 'success' : 'neutral'}>{t(withdrawn ? 'hse.read.actionWithdrawn' : done ? 'hse.read.actionDone' : 'hse.read.actionOpen')}</Badge>
      <View style={{ flexShrink: 1, gap: 2 }}>
        <AppText>{action.text ?? t(event.description === null ? 'hse.read.anonymised' : 'hse.read.actionWithheld')}</AppText>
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
        {manages && !done && !withdrawn && <ActOn action={action} event={event} accountId={accountId} worksiteId={worksiteId} onTyped={onTyped} />}
      </View>
    </View>
  );
}

/** Marking an action done — asked first, nothing takes it back — or withdrawing one decided by mistake, with why. */
function ActOn({ action, event, accountId, worksiteId, onTyped }: { action: IHseAction; event: IHseEvent; accountId: string; worksiteId: string; onTyped: SayTyped }) {
  const { t } = useI18n();
  const colors = useColors();
  const done = useHseActionDone(accountId, worksiteId, event.id, action.id);
  const withdraw = useWithdrawHseAction(accountId, worksiteId, event.id, action.id);
  // Asked here, not in a window of the system: it would outlive the screen, and the session.
  const [asking, setAsking] = useState(false);
  const markDone = () => {
    setAsking(false);
    done.mutate();
  };
  return (
    <>
      {done.error && (
        <View accessibilityRole="alert">
          <AppText style={{ color: colors.danger }}>{t(refusalKey(done.error, 'doneForm'))}</AppText>
        </View>
      )}
      {asking ? (
        <View accessibilityLiveRegion="polite" style={[styles.confirm, { borderColor: colors.borderStrong }]}>
          <AppText style={{ fontWeight: '600' }}>{t('hse.doneForm.forGood')}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button style={{ flexGrow: 1 }} onPress={() => setAsking(false)}>
              {t('hse.doneForm.keep')}
            </Button>
            <Button style={{ flexGrow: 1 }} onPress={markDone}>
              {t('hse.doneForm.open')}
            </Button>
          </View>
        </View>
      ) : (
        <Button onPress={() => setAsking(true)} disabled={done.isPending}>
          {t('hse.doneForm.open')}
        </Button>
      )}
      <ReasonForm form="withdrawForm" write={withdraw} onTyped={onTyped} />
    </>
  );
}

const styles = StyleSheet.create({
  action: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  confirm: { gap: space.md, padding: space.md, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
});
