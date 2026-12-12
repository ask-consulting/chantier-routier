import { EXPENSE_PAID_FROM_LABELS, EXPENSE_TYPE_LABELS, ExpensePaidFrom, ExpenseType, parseExpenseAmount, Permission, type IExpenseWorker } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { BrickWall, Camera, CircleCheck, Ellipsis, Forklift, Fuel, Handshake, HardHat, Truck, UserRound, Wrench } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { useWorksites } from '@/features/worksites/queries';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { useKeptWords, useNotKept } from '@/shared/offline/not-kept';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { fromApiOrPhone, type Read } from '@/shared/offline/from-api-or-phone';
import { discardFile } from '@/shared/offline/photo-store';
import { siteDay } from '@/features/attendance/model/attendance';
import { formatDay, siteTime } from '@/features/journal/model/day';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { useFormPhotos } from '@/shared/lib/use-form-photos';
import { usePreparePhoto } from '@/shared/lib/use-prepare-photo';
import { STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { workerLabel, worksiteLabels } from '@/shared/lib/same-names';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { TakenPhoto } from '@/shared/ui/taken-photo';
import { TILE_GAP, tileWidth, useTextRoom } from '@/shared/ui/text-room';
import { expenseKeys, fetchExpenseWorkers, fetchMyExpenses } from '../api';
import { keepWorkers, readWorkers } from '../offline/storage';
import { dayOf } from '@/shared/lib/site-day';
import { AlikeNote } from '@/shared/ui/alike-note';
import { useExpenseQueue } from '../offline/queue-provider';
import { paysMachine } from '../model/machine';
import { EXPENSE_EQUIPMENT_READY } from '../ready';
import { MachinePicker, useExpenseMachines } from './machine-picker';
import { SUBCONTRACTS_READY } from '../contract-ready';
import { contractAnswer, goneWords, type ContractChoice } from '../model/contract';
import { ContractPicker, SendOutside, useContracts } from './contract-picker';

const ICONS: Record<ExpenseType, typeof Fuel> = {
  [ExpenseType.FUEL]: Fuel,
  [ExpenseType.MATERIALS]: BrickWall,
  [ExpenseType.RENTAL]: Truck,
  [ExpenseType.ADVANCE]: UserRound,
  [ExpenseType.REPAIR]: Wrench,
  [ExpenseType.LABOR]: HardHat,
  [ExpenseType.EQUIPMENT]: Forklift,
  [ExpenseType.SUBCONTRACTING]: Handshake,
  [ExpenseType.OTHER]: Ellipsis,
};
/** The till's everyday ones first. */
const TYPES = [
  ExpenseType.FUEL,
  ExpenseType.MATERIALS,
  ExpenseType.RENTAL,
  ExpenseType.ADVANCE,
  ExpenseType.REPAIR,
  ExpenseType.LABOR,
  ExpenseType.EQUIPMENT,
  ExpenseType.SUBCONTRACTING,
  ExpenseType.OTHER,
];
const PAID_FROM = [ExpensePaidFrom.WORKSITE_CASH, ExpensePaidFrom.COMPANY, ExpensePaidFrom.OWN_POCKET];

/**
 * An expense: the amount, big, then what for, where, who paid — and the
 * receipt as a photo. Entered, it goes to the queue: sent at once with
 * network, kept on the phone without, seven days at most — the person's own
 * entry, the one amount the phone may hold. One key per entry: sent twice, it
 * is recorded once. The camera's original goes once prepared; the prepared
 * photo moves to the queue, or goes when replaced or left behind.
 */
export function ExpenseScreen() {
  const colors = useColors();
  const notKept = useNotKept('expenses');
  const room = useTextRoom();
  const { width, fontScale } = useWindowDimensions();
  // The screen's margin, the card's and its border, on both sides.
  const tile = tileWidth(width, fontScale, 2 * (space.md + space.lg + StyleSheet.hairlineWidth));
  const { t, locale, formatAmount } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const allows = useAllows();
  const queue = useExpenseQueue();
  const { takePhoto } = usePhotoPicker();
  const prepare = usePreparePhoto();
  const worksites = (useWorksites(accountId).data?.value ?? []).filter((worksite) => allows(Permission.EXPENSE_RECORD, worksite.id));

  const [amount, setAmount] = useState('');
  const [type, setType] = useState<ExpenseType | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  // An advance's worker, chosen on that worksite: another worksite chosen, nobody is.
  const [worker, setWorker] = useState<{ worksiteId: string; id: string } | null>(null);
  // The machine a fuel or repair expense pays, if one (docs/30 §12.4): of that day there, so another day, kind or worksite empties it.
  const [machine, setMachine] = useState<{ on: string; id: string } | null>(null);
  // The contract a « Sous-traitance » expense pays, or « outside » (docs/35 §5): said by the person for that worksite, never chosen ahead.
  const [contract, setContract] = useState<ContractChoice | null>(null);
  const [paidFrom, setPaidFrom] = useState(ExpensePaidFrom.WORKSITE_CASH);
  const [daysBack, setDaysBack] = useState<0 | 1>(0);
  const [label, setLabel] = useState('');
  const [supplier, setSupplier] = useState('');
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ key: string; amount: number; type: ExpenseType; worksiteId: string } | null>(null);
  const [clientId, setClientId] = useState(() => randomUUID());
  const { busy, once } = useOneEntry();
  const handOver = useFormPhotos(photo ? [photo] : []);

  const worksiteId = chosen ?? worksites[0]?.id ?? null;
  const advance = type === ExpenseType.ADVANCE;
  const team = useExpenseTeam(accountId, advance ? worksiteId : null);
  // Only one still in the team as last read: one gone from it since is chosen no more.
  const workerId = advance && worker && worker.worksiteId === worksiteId && team.data?.value.some((one) => one.id === worker.id) ? worker.id : null;
  const spentOn = dayOf(new Date(), daysBack);
  const asksMachine = EXPENSE_EQUIPMENT_READY && paysMachine(type);
  const machines = useExpenseMachines(accountId, asksMachine ? worksiteId : null, spentOn);
  // Only one still there that day as last read, as for the team.
  const equipmentId = asksMachine && machine?.on === spentOn && machines.data?.value.some((one) => one.id === machine.id) ? machine.id : null;
  const asksContract = SUBCONTRACTS_READY && type === ExpenseType.SUBCONTRACTING;
  const { contracts, again: readContracts } = useContracts(accountId, asksContract ? worksiteId : null);
  const contractHere = contract?.worksiteId === worksiteId ? contract : null;
  const subcontractId = asksContract ? contractAnswer(contracts, contractHere) : null;
  const contractGone = Boolean(contractHere?.id) && subcontractId === undefined && contracts.kind !== 'reading';
  const millimes = parseExpenseAmount(amount);
  const field = [styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }];

  const submit = async () => {
    setError(null);
    const worksite = worksites.find((one) => one.id === worksiteId);
    // An advance names who receives it — it comes off their pay — before the API asks it.
    const missing = millimes === null ? 'amount' : !type ? 'type' : !worksite ? 'worksite' : advance && !workerId ? 'worker' : null;
    if (missing || millimes === null || !type || !worksite) {
      setError(`expense.errors.${missing}`);
      return;
    }
    if (subcontractId === undefined) {
      // However many times it is pressed: one chosen then gone holds the expense until another answer is given.
      setError(contractGone ? goneWords(contracts) : 'expense.errors.contract');
      return;
    }
    // Midnight gone by since the screen was drawn: the machine was chosen for the other day.
    const day = dayOf(new Date(), daysBack);
    if (equipmentId && day !== spentOn) {
      setMachine(null);
      setError('expense.errors.dayChanged');
      return;
    }
    const entry = { key: clientId, worksiteId: worksite.id, worksiteName: worksite.name, type, amount: millimes, spentOn: day, label: label.trim() || null, supplier: supplier.trim() || null, paidFrom, ...(workerId ? { workerId } : {}), ...(equipmentId ? { equipmentId } : {}), ...(subcontractId ? { subcontractId } : {}) };
    await once(async () => {
      try {
        await handOver(() => queue.record(entry, photo?.uri ?? null));
      } catch {
        // The phone could not move the receipt: nothing is queued, all typed is still there.
        setError('expense.errors.failed');
        return;
      }
      setPhoto(null);
      setSaved({ key: entry.key, amount: entry.amount, type: entry.type, worksiteId: entry.worksiteId });
    });
  };

  const chooseDay = (back: 0 | 1) => {
    setDaysBack(back);
    setMachine(null);
  };

  /** Another entry: a new key, no photo, any worksite. */
  const again = () => {
    setSaved(null);
    setError(null);
    setAmount('');
    setType(null);
    setLabel('');
    setSupplier('');
    setWorker(null);
    if (photo) discardFile(photo.uri);
    setPhoto(null);
    setClientId(randomUUID());
  };

  if (saved) {
    const queued = queue.expenses.find((expense) => expense.key === saved.key);
    const state = !queued ? 'sent' : queued.refused ? 'refused' : 'kept';
    return (
      <Screen edges={['bottom']}>
        {state === 'kept' && notKept ? (
          <AppText style={{ color: colors.danger }}>{t('notKept.entry')}</AppText>
        ) : (
          <View style={[styles.box, { backgroundColor: colors.successSubtle, flexDirection: 'row', gap: space.sm }]}>
            <CircleCheck size={20} color={colors.successOnSubtle} />
            <AppText style={{ color: colors.successOnSubtle, fontWeight: '600', flex: 1 }}>
              {t(`expense.saved.${state}`, { amount: formatAmount(saved.amount), type: EXPENSE_TYPE_LABELS[saved.type][locale] })}
            </AppText>
          </View>
        )}
        {queued?.refused && <AppText style={{ color: colors.danger }}>{t(queued.refused)}</AppText>}
        <Button onPress={again}>{t('expense.another')}</Button>
        <Button variant="primary" onPress={() => router.back()}>
          {t('screens.back')}
        </Button>
        <MyExpenses accountId={accountId} worksiteId={saved.worksiteId} />
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <Waiting />
      <Card style={{ padding: space.xl, alignItems: 'center', gap: 4 }}>
        <AppText variant="muted">{t('expense.amount')}</AppText>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm, maxWidth: '100%' }}>
          <TextInput
            value={amount}
            onChangeText={(value) => {
              setAmount(value);
              setError(null);
            }}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={colors.fgSubtle}
            accessibilityLabel={t('expense.amount')}
            maxLength={16}
            style={[styles.amount, { color: colors.fg }]}
          />
        </View>
        {/* What will be recorded, read back before it is sent: « 12,500 » is twelve dinars and a half. */}
        <View accessibilityLiveRegion="polite">
          <AppText variant="small">{millimes === null ? t('expense.amountHint') : t('expense.recognized', { amount: formatAmount(millimes) })}</AppText>
        </View>
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="title">{t('expense.whatFor')}</AppText>
        <View style={styles.tiles}>
          {TYPES.map((key) => {
            const Icon = ICONS[key];
            const on = type === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  setType(key);
                  setMachine(null);
                  setContract(null);
                  setError(null);
                }}
                style={[
                  styles.tile,
                  { width: tile },
                  on
                    ? { borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.primarySubtle }
                    : { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surfaceRaised },
                ]}
              >
                <Icon size={22} color={on ? colors.primaryOnSubtle : colors.fg} />
                <AppText variant="muted" style={{ color: on ? colors.primaryOnSubtle : colors.fg, fontWeight: '700', textAlign: 'center' }}>
                  {EXPENSE_TYPE_LABELS[key][locale]}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">{t('expense.worksite')}</AppText>
        {worksites.length === 0 ? (
          <AppText>{t('expense.noWorksite')}</AppText>
        ) : (
          <View style={styles.wrap}>
            {worksites.map((worksite, index) => (
                <Chip key={worksite.id} on={worksiteId === worksite.id} label={worksiteLabels(worksites)[index]!} onPress={() => {
                  setChosen(worksite.id);
                  setMachine(null);
                }} />
              ))}
          </View>
        )}
        {advance && worksiteId && (
          <TeamPicker
            team={team}
            chosen={workerId}
            onChoose={(id) => {
              setWorker({ worksiteId, id });
              setError(null);
            }}
          />
        )}
        {asksContract && worksiteId && (
          <ContractPicker
            contracts={contracts}
            again={readContracts}
            answer={subcontractId}
            gone={contractGone}
            onChoose={(id) => {
              setContract({ worksiteId, id, unread: contracts.kind === 'unread' });
              setError(null);
            }}
          />
        )}
        <AppText variant="muted">{t('expense.when')}</AppText>
        <View style={styles.wrap}>
          <Chip on={daysBack === 0} label={t('expense.today')} onPress={() => chooseDay(0)} />
          <Chip on={daysBack === 1} label={t('expense.yesterday')} onPress={() => chooseDay(1)} />
        </View>
        {asksMachine && worksiteId && (
          <MachinePicker
            machines={machines}
            chosen={equipmentId}
            onChoose={(id) => {
              setMachine(id === null ? null : { on: spentOn, id });
              setError(null);
            }}
          />
        )}
        <AppText variant="muted">{t('expense.paidFrom')}</AppText>
        <View style={styles.wrap}>
          {PAID_FROM.map((key) => (
            <Chip key={key} on={paidFrom === key} label={EXPENSE_PAID_FROM_LABELS[key][locale]} onPress={() => setPaidFrom(key)} />
          ))}
        </View>
        <TextInput value={label} onChangeText={setLabel} accessibilityLabel={t('expense.label')} placeholder={t('expense.label')} placeholderTextColor={colors.fgSubtle} maxLength={200} style={field} />
        <TextInput value={supplier} onChangeText={setSupplier} accessibilityLabel={t('expense.supplier')} placeholder={t('expense.supplier')} placeholderTextColor={colors.fgSubtle} maxLength={200} style={field} />
        <View style={[styles.receipt, { borderTopColor: colors.border }]}>
          <View style={[styles.preview, { backgroundColor: colors.surfaceMuted }]}>
            {photo ? <TakenPhoto photo={photo} style={StyleSheet.absoluteFill} label={t('expense.receipt')} /> : <Camera size={24} color={colors.fgMuted} />}
          </View>
          <View style={room(80)}>
            <AppText style={{ fontWeight: '600' }}>{t('expense.receipt')}</AppText>
            <AppText variant="muted">{photo ? t('expense.receiptTaken') : t('expense.receiptHint')}</AppText>
          </View>
          <Button
            onPress={async () => {
              const [taken] = await takePhoto();
              const prepared = taken && (await prepare(taken));
              if (prepared) {
                if (photo) discardFile(photo.uri);
                setPhoto(prepared);
              }
            }}
          >
            {photo ? t('expense.retake') : t('expense.take')}
          </Button>
        </View>
      </Card>

      {error && (
        <View accessibilityRole="alert" style={[styles.box, { backgroundColor: colors.dangerSubtle }]}>
          <AppText style={{ color: colors.dangerOnSubtle }}>{t(error)}</AppText>
        </View>
      )}
      <Button variant="primary" style={{ minHeight: 52 }} onPress={() => void submit()} disabled={busy}>
        {t('expense.submit')}
      </Button>
      {worksiteId && <MyExpenses accountId={accountId} worksiteId={worksiteId} />}
    </Screen>
  );
}

/**
 * Who an advance goes to: the worksite's active team, by name. Read from the
 * API, kept on the phone per account and worksite — names only, seven days at
 * most — so an advance is entered without network too.
 */
function useExpenseTeam(accountId: string, worksiteId: string | null) {
  return useQuery({
    queryKey: expenseKeys.workers(accountId, worksiteId ?? ''),
    queryFn: (): Promise<Read<IExpenseWorker[]>> =>
      fromApiOrPhone(
        () => fetchExpenseWorkers(worksiteId!),
        (read) => keepWorkers(accountId, worksiteId!, read),
        (read) => read,
        () => readWorkers(accountId, worksiteId!),
      ),
    enabled: Boolean(accountId) && worksiteId !== null,
    networkMode: 'always',
    gcTime: 60_000,
  });
}

function TeamPicker({ team, chosen, onChoose }: { team: ReturnType<typeof useExpenseTeam>; chosen: string | null; onChoose(id: string): void }) {
  const { t, locale } = useI18n();
  return (
    <>
      <AppText variant="muted">{t('expense.worker')}</AppText>
      {team.data ? (
        team.data.value.length === 0 ? (
          <AppText>{t('expense.noTeam')}</AppText>
        ) : (
          // One choice among them, named for a screen reader as the field it is.
          <View accessibilityRole="radiogroup" accessibilityLabel={t('expense.worker')} style={styles.wrap}>
            {team.data.value.map((one) => (
              <Chip key={one.id} on={chosen === one.id} label={workerLabel(one.name, one, t)} onPress={() => onChoose(one.id)} />
            ))}
          </View>
        )
      ) : team.isError ? (
        <View style={{ gap: space.sm }}>
          <AppText>{t('expense.teamFailed')}</AppText>
          <Button onPress={() => void team.refetch()}>{t('expense.teamAgain')}</Button>
        </View>
      ) : (
        <AppText variant="muted">{t('expense.teamLoading')}</AppText>
      )}
      {team.data?.keptAt != null && (
        <AppText variant="small">{t('expense.teamKeptOn', { day: formatDay(siteDay(new Date(team.data.keptAt)), locale), time: siteTime(new Date(team.data.keptAt).toISOString(), locale) })}</AppText>
      )}
      {team.data && <AlikeNote of={team.data.value} />}
      <AppText variant="small">{t('expense.workerHint')}</AppText>
    </>
  );
}

/** The expenses on the phone not yet taken by the API: waiting for the network, or refused — given up by the person. */
function Waiting() {
  const room = useTextRoom();
  const { t, locale, formatAmount } = useI18n();
  const words = useKeptWords('expenses');
  const colors = useColors();
  const { takePhoto } = usePhotoPicker();
  const prepare = usePreparePhoto();
  const { expenses, discard, restart, retry, retakePhoto, sendWithoutPhoto, sendWithoutMachine, sendOutsideContract } = useExpenseQueue();
  if (expenses.length === 0) {
    return null;
  }
  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      <AppText variant="title">{t('expense.waiting', { count: expenses.length })}</AppText>
      {expenses.map((expense) => (
        <View key={expense.key} style={{ gap: 4 }}>
          <View style={styles.line}>
            <AppText style={room(100)}>
              {EXPENSE_TYPE_LABELS[expense.type][locale]} · {expense.worksiteName}
            </AppText>
            <AppText style={{ fontWeight: '600' }}>{formatAmount(expense.amount)}</AppText>
          </View>
          {/* Which one is not kept on the phone: only that there is one. */}
          {expense.subcontractId && <AppText variant="small">{t('expense.onContract')}</AppText>}
          <AppText variant="small" style={expense.refused || expense.photoLost ? { color: colors.danger } : undefined}>
            {t(expense.refused ?? (expense.photoLost ? 'expense.photoLost' : words('expense.keptNote')))}
          </AppText>
          <View style={styles.line}>
            {/* The key names another entry: the same expense, sent as a new one. */}
            {expense.refused === 'expense.errors.clientIdTaken' && <Button onPress={() => void restart(expense.key)}>{t('expense.restart')}</Button>}
            {expense.refused === 'expense.errors.equipmentId' && <Button onPress={() => sendWithoutMachine(expense.key)}>{t('expense.sendWithoutMachine')}</Button>}
            {expense.refused === 'expense.errors.subcontractId' && <SendOutside onSend={() => sendOutsideContract(expense.key)} />}
            {expense.refused === STORAGE_FULL_NOTE && (
              <>
                <Button onPress={() => retry(expense.key)}>{t('storageFull.retry')}</Button>
                <Button onPress={() => sendWithoutPhoto(expense.key)}>{t('expense.sendWithoutPhoto')}</Button>
              </>
            )}
            {expense.photoLost && !expense.refused && (
              <>
                <Button
                  onPress={async () => {
                    const [taken] = await takePhoto();
                    const prepared = taken && (await prepare(taken));
                    if (prepared) {
                      // Moved onto the row — or gone: nobody else holds it.
                      await retakePhoto(expense.key, prepared.uri).catch(() => discardFile(prepared.uri));
                    }
                  }}
                >
                  {t('expense.retakeLost')}
                </Button>
                <Button onPress={() => sendWithoutPhoto(expense.key)}>{t('expense.sendWithoutPhoto')}</Button>
              </>
            )}
            <Button onPress={() => discard(expense.key)}>{t('expense.discard')}</Button>
          </View>
        </View>
      ))}
    </Card>
  );
}

/** The person's own last expenses there: online only, held in memory a minute, never on the phone. */
function MyExpenses({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const room = useTextRoom();
  const { t, locale, formatAmount } = useI18n();
  const colors = useColors();
  const mine = useQuery({ queryKey: expenseKeys.mine(accountId, worksiteId), queryFn: () => fetchMyExpenses(worksiteId), networkMode: 'online', gcTime: 60_000 });
  const recent = (mine.data ?? []).slice(0, 5);
  if (recent.length === 0) {
    return null;
  }
  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      <AppText variant="title">{t('expense.mine')}</AppText>
      {recent.map((expense) => (
        <View key={expense.id} style={styles.line}>
          <View style={room(100)}>
            <AppText style={{ textDecorationLine: expense.cancelledAt ? 'line-through' : 'none' }}>
              {EXPENSE_TYPE_LABELS[expense.type][locale]} · {expense.spentOn}
            </AppText>
            {/* The machine it pays, as the API names it; absent from one that does not say it yet. */}
            {expense.equipmentLabel ? <AppText variant="small">{`\u2068${expense.equipmentLabel}\u2069`}</AppText> : null}
          </View>
          <AppText style={{ fontWeight: '600', color: expense.cancelledAt ? colors.fgMuted : colors.fg }}>
            {expense.cancelledAt ? t('expense.cancelled') : formatAmount(expense.amount)}
          </AppText>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  amount: { minWidth: 80, flexShrink: 1, fontSize: 40, fontWeight: '800', textAlign: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP },
  tile: { minHeight: 84, borderRadius: radius.surface, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
  receipt: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  preview: { width: 60, height: 60, borderRadius: radius.control, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  box: { padding: space.md, borderRadius: radius.control },
});
