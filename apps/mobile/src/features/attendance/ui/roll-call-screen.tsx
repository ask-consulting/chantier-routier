import { Permission, type IAttendanceEntry, type IMyWorksite, type IRecordAttendance } from '@chantia/shared';
import { CircleCheck, Lock } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { usePermission } from '@/features/session/use-permission';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { AppText, Avatar, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { lastWorksite, rememberWorksite } from '../last-worksite';
import { attendanceError, dayLabel, MAX_REASON, presentCount, readError, reasonError, siteDay } from '../model/attendance';
import { useAttendanceDay, useMyWorksites, useRecordAttendance, useValidateDay } from '../queries';

/** The day on the worksite's clock, moved on when the app comes back after midnight. */
function useSiteDay(): string {
  const [today, setToday] = useState(() => siteDay());
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setToday(siteDay());
      }
    });
    return () => listener.remove();
  }, []);
  return today;
}

/**
 * The roll call of the day, on the API: the worksite first — the last one
 * chosen by this account, if it is still one of theirs — then everybody
 * expected on it, one tap each.
 */
export function RollCallScreen() {
  const { user } = useSession();
  const accountId = user?.id ?? null;
  const worksites = useMyWorksites();
  const today = useSiteDay();
  const [chosen, setChosen] = useState<string | null>(null);

  const list = worksites.data;
  useEffect(() => {
    if (!accountId || !list) {
      return;
    }
    let live = true;
    void lastWorksite(accountId).then((kept) => {
      if (!live) {
        return;
      }
      const still = kept !== null && list.some((worksite) => worksite.id === kept) ? kept : null;
      // One worksite only: there is nothing to choose.
      setChosen((current) => current ?? still ?? (list.length === 1 ? list[0]!.id : null));
    });
    return () => {
      live = false;
    };
  }, [accountId, list]);

  // A worksite the person is no longer on is not shown, even if it was chosen.
  const worksite = list?.find((candidate) => candidate.id === chosen) ?? null;

  const choose = (id: string) => {
    setChosen(id);
    if (accountId) {
      void rememberWorksite(accountId, id);
    }
  };

  if (worksites.isPending) {
    return (
      <Screen>
        <AppText variant="muted">Chargement de vos chantiers…</AppText>
      </Screen>
    );
  }
  if (worksites.isError) {
    return (
      <Screen>
        <Card style={styles.card}>
          <AppText>{readError(worksites.error)}</AppText>
          <Button onPress={() => void worksites.refetch()}>Réessayer</Button>
        </Card>
      </Screen>
    );
  }
  if (worksites.data.length === 0) {
    return (
      <Screen>
        <Card style={styles.card}>
          <AppText variant="title">Pointage du jour</AppText>
          <AppText variant="muted">Aucun chantier en cours ou à venir ne vous est confié.</AppText>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      {worksites.data.length > 1 ? (
        <View style={styles.choices} accessibilityLabel="Chantier à pointer">
          {worksites.data.map((candidate) => (
            <Chip key={candidate.id} on={candidate.id === worksite?.id} label={candidate.name} onPress={() => choose(candidate.id)} />
          ))}
        </View>
      ) : null}
      {worksite ? (
        // Keyed: another worksite or another day starts from nothing pending.
        <RollCall key={`${worksite.id}:${today}`} worksite={worksite} date={today} />
      ) : (
        <Card style={styles.card}>
          <AppText variant="title">Pointage du jour</AppText>
          <AppText variant="muted">Choisissez le chantier à pointer.</AppText>
        </Card>
      )}
    </Screen>
  );
}

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _gone, ...rest } = record;
  return rest;
};

function RollCall({ worksite, date }: { worksite: IMyWorksite; date: string }) {
  const colors = useColors();
  const day = useAttendanceDay(worksite.id, date);
  const record = useRecordAttendance(worksite.id, date);
  const validate = useValidateDay(worksite.id, date);
  const canRecord = usePermission(Permission.TIMESHEET_RECORD, worksite.id);
  const canManage = usePermission(Permission.TIMESHEET_MANAGE, worksite.id);
  const canCorrect = usePermission(Permission.TIMESHEET_CORRECT, worksite.id);

  // What was tapped and not answered yet, by worker: shown at once, over what the API last said.
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [dayError, setDayError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<IAttendanceEntry | null>(null);
  // The latest tap per worker: an older answer does not clear a newer tap.
  const taps = useRef<Record<string, number>>({});

  /** Sends one worker's state; the refusal, if any, in words — also shown under the row. */
  const send = async (entry: IAttendanceEntry, body: IRecordAttendance): Promise<string | null> => {
    const tap = (taps.current[entry.workerId] ?? 0) + 1;
    taps.current[entry.workerId] = tap;
    setPending((current) => ({ ...current, [entry.workerId]: body.present }));
    setRowErrors((current) => without(current, entry.workerId));
    try {
      await record.mutateAsync({ workerId: entry.workerId, body });
      return null;
    } catch (error) {
      const refused = attendanceError(error);
      setRowErrors((current) => ({ ...current, [entry.workerId]: refused }));
      return refused;
    } finally {
      if (taps.current[entry.workerId] === tap) {
        setPending((current) => without(current, entry.workerId));
      }
    }
  };

  if (day.isPending) {
    return <AppText variant="muted">Chargement du pointage…</AppText>;
  }
  if (day.isError) {
    return (
      <Card style={styles.card}>
        <AppText>{readError(day.error)}</AppText>
        <Button onPress={() => void day.refetch()}>Réessayer</Button>
      </Card>
    );
  }

  const roll = day.data;
  const locked = roll.validatedAt !== null;
  const shown = (entry: IAttendanceEntry): boolean | null => pending[entry.workerId] ?? entry.present;
  const present = roll.entries.filter((entry) => shown(entry) === true).length;
  const untapped = roll.entries.filter((entry) => shown(entry) === null).length;

  const tap = (entry: IAttendanceEntry) => {
    if (locked) {
      setCorrecting(entry);
      return;
    }
    // Present: the task is left to the API, which takes the worker's only one.
    void send(entry, { present: shown(entry) !== true });
  };

  const everybody = async () => {
    for (const entry of roll.entries.filter((candidate) => shown(candidate) !== true)) {
      await send(entry, { present: true });
    }
  };

  const confirmValidation = async () => {
    setDayError(null);
    try {
      await validate.mutateAsync();
      setConfirming(false);
    } catch (error) {
      setDayError(attendanceError(error));
    }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.between}>
        <View style={{ flex: 1 }}>
          <AppText variant="title">Pointage du jour</AppText>
          <AppText variant="muted">
            {worksite.name} · {dayLabel(date)}
          </AppText>
        </View>
        <View style={{ alignItems: 'flex-end' }} accessibilityLiveRegion="polite">
          <AppText style={{ fontSize: text.xxl, fontWeight: '700', color: colors.success }}>
            {present} / {roll.entries.length}
          </AppText>
          <AppText variant="small">présents</AppText>
        </View>
      </View>

      {locked ? (
        <View style={[styles.notice, { backgroundColor: colors.successSubtle }]}>
          <Lock size={18} color={colors.successOnSubtle} />
          <AppText style={{ flex: 1, color: colors.successOnSubtle }}>
            Pointage validé.{' '}
            {canCorrect ? 'Touchez une personne pour corriger, avec un motif.' : 'Seul un chef de chantier ou un administrateur peut le corriger.'}
          </AppText>
        </View>
      ) : null}

      {roll.entries.length === 0 ? (
        <AppText variant="muted">Personne n&apos;est prévu sur ce chantier aujourd&apos;hui.</AppText>
      ) : null}

      {!locked && canRecord && roll.entries.length > 0 ? (
        <Button onPress={() => void everybody()} disabled={present === roll.entries.length}>
          Tous présents
        </Button>
      ) : null}

      {roll.entries.map((entry) => {
        const here = shown(entry);
        const state = here === true ? 'présent' : here === false ? 'absent' : 'pas encore pointé';
        const editable = locked ? canCorrect : canRecord;
        const waiting = entry.workerId in pending;
        const task = entry.tasks.find((candidate) => candidate.id === entry.taskId);
        return (
          <View key={entry.workerId} style={{ gap: space.xs }}>
            <Pressable
              accessibilityRole={editable ? 'button' : undefined}
              accessibilityLabel={`${entry.workerName}, ${state}`}
              accessibilityState={{ selected: here === true, disabled: !editable, busy: waiting }}
              disabled={!editable}
              onPress={() => tap(entry)}
              style={[
                styles.row,
                {
                  borderColor: here === true ? colors.success : colors.border,
                  backgroundColor: here === true ? colors.successSubtle : colors.surfaceRaised,
                  opacity: waiting ? 0.6 : 1,
                },
              ]}
            >
              <Avatar name={entry.workerName} size="lg" decorative />
              <View style={{ flex: 1 }}>
                <AppText style={{ fontWeight: '700' }}>{entry.workerName}</AppText>
                <AppText variant="muted">{[entry.qualification, here === true ? task?.label : null].filter(Boolean).join(' · ') || ' '}</AppText>
              </View>
              <View
                style={[
                  styles.pill,
                  { backgroundColor: here === true ? colors.success : here === false ? colors.dangerSubtle : colors.surfaceMuted },
                ]}
              >
                <AppText
                  variant="muted"
                  style={{ fontWeight: '700', color: here === true ? colors.fgOnAccent : here === false ? colors.dangerOnSubtle : colors.fgMuted }}
                >
                  {here === true ? 'Présent' : here === false ? 'Absent' : 'À pointer'}
                </AppText>
              </View>
            </Pressable>
            {/* Several tasks that day: the foreman says which one the day is costed on. */}
            {here === true && !locked && canRecord && entry.tasks.length > 1 ? (
              <View style={styles.choices} accessibilityLabel={`Tâche de ${entry.workerName}`}>
                {entry.tasks.map((candidate) => (
                  <Chip
                    key={candidate.id}
                    on={candidate.id === entry.taskId}
                    label={candidate.label}
                    onPress={() => void send(entry, { present: true, taskId: candidate.id })}
                  />
                ))}
              </View>
            ) : null}
            {rowErrors[entry.workerId] ? (
              <View accessibilityLiveRegion="polite">
                <AppText style={{ color: colors.danger }}>{rowErrors[entry.workerId]}</AppText>
              </View>
            ) : null}
          </View>
        );
      })}

      {!locked && canManage && roll.entries.length > 0 ? (
        confirming ? (
          <View style={[styles.confirm, { borderColor: colors.borderStrong }]}>
            <AppText>
              {untapped > 0
                ? `${untapped} personne${untapped > 1 ? 's' : ''} pas encore pointée${untapped > 1 ? 's' : ''} ${untapped > 1 ? 'seront marquées' : 'sera marquée'} absente${untapped > 1 ? 's' : ''}. `
                : ''}
              Une fois validé, le pointage ne se corrige plus qu&apos;avec un motif.
            </AppText>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button style={{ flex: 1 }} onPress={() => setConfirming(false)} disabled={validate.isPending}>
                Annuler
              </Button>
              <Button variant="primary" style={{ flex: 1 }} onPress={() => void confirmValidation()} disabled={validate.isPending}>
                Confirmer
              </Button>
            </View>
          </View>
        ) : (
          <Button variant="primary" style={{ minHeight: 52 }} onPress={() => setConfirming(true)} disabled={Object.keys(pending).length > 0}>
            Valider le pointage
          </Button>
        )
      ) : null}

      {locked && roll.entries.length > 0 ? (
        <View style={[styles.notice, { backgroundColor: colors.successSubtle }]}>
          <CircleCheck size={18} color={colors.successOnSubtle} />
          <AppText style={{ color: colors.successOnSubtle, fontWeight: '600' }}>
            {presentCount(roll)} présent{presentCount(roll) > 1 ? 's' : ''} sur {roll.entries.length}.
          </AppText>
        </View>
      ) : null}

      {dayError ? (
        <View accessibilityLiveRegion="polite">
          <AppText style={{ color: colors.danger }}>{dayError}</AppText>
        </View>
      ) : null}

      {/* Keyed: each correction starts with an empty reason. */}
      {correcting ? <CorrectionDialog key={correcting.workerId} entry={correcting} onClose={() => setCorrecting(null)} onSend={send} /> : null}
    </Card>
  );
}

/**
 * A validated day changed by the office: the other state, and why — the
 * reason is kept with the correction. Online only, as the validation.
 */
function CorrectionDialog({
  entry,
  onClose,
  onSend,
}: {
  entry: IAttendanceEntry;
  onClose: () => void;
  onSend: (entry: IAttendanceEntry, body: IRecordAttendance) => Promise<string | null>;
}) {
  const colors = useColors();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const target = entry.present !== true;

  const submit = async () => {
    const refused = reasonError(reason);
    if (refused) {
      setError(refused);
      return;
    }
    setSending(true);
    const failed = await onSend(entry, { present: target, reason: reason.trim() });
    setSending(false);
    if (failed) {
      setError(failed);
    } else {
      onClose();
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.scrim, { backgroundColor: colors.scrim }]}>
        <Card style={styles.card}>
          <AppText variant="title">Corriger le pointage</AppText>
          <AppText>
            Marquer {entry.workerName} {target ? 'présent' : 'absent'}.
          </AppText>
          <TextInput
            value={reason}
            onChangeText={(value) => {
              setReason(value);
              setError(null);
            }}
            maxLength={MAX_REASON}
            multiline
            placeholder="Motif (obligatoire)"
            placeholderTextColor={colors.fgSubtle}
            accessibilityLabel="Motif de la correction"
            style={[styles.input, { color: colors.fg, borderColor: colors.borderStrong }]}
          />
          {error ? <AppText style={{ color: colors.danger }}>{error}</AppText> : null}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button style={{ flex: 1 }} onPress={onClose} disabled={sending}>
              Annuler
            </Button>
            <Button variant="primary" style={{ flex: 1 }} onPress={() => void submit()} disabled={sending}>
              Corriger
            </Button>
          </View>
        </Card>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.md },
  between: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.md },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.surface, borderWidth: 2 },
  pill: { height: 32, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: 'center' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.control },
  confirm: { gap: space.md, padding: space.md, borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth },
  scrim: { flex: 1, justifyContent: 'center', padding: space.lg },
  input: { minHeight: 88, borderWidth: 1, borderRadius: radius.control, padding: space.md, fontSize: text.md, textAlignVertical: 'top' },
});
