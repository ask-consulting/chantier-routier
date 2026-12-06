import { EXPENSE_PAID_FROM_LABELS, EXPENSE_TYPE_LABELS, ExpensePaidFrom, ExpenseType, Permission, type IExpense } from '@chantia/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { BrickWall, Camera, CircleCheck, Ellipsis, Forklift, Fuel, Handshake, HardHat, Truck, UserRound, Wrench } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useAllows } from '@/features/session/use-permission';
import { stillOpen, writeTicket } from '@/shared/offline/outbox';
import { useWorksites } from '@/features/worksites/queries';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { discardFile } from '@/shared/offline/photo-store';
import { preparePhoto, type PreparedPhoto } from '@/shared/lib/prepare-photo';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { radius, space, text } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card, Chip, Screen } from '@/shared/ui/kit';
import { expenseKeys, fetchMyExpenses, recordExpense, uploadReceipt } from '../api';
import { dayOf, expenseAmountOf, expenseError } from '../model/expense';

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
 * An expense, online: the amount, big, then what for, where, who paid — and
 * the receipt as a photo. One key for the whole entry: sent again after a lost
 * answer, it is recorded once. Nothing of it stays on the phone: the photo's
 * files go once prepared, replaced or sent; the amount lives in the form only.
 */
export function ExpenseScreen() {
  const colors = useColors();
  const { t, locale, formatAmount } = useI18n();
  const { user } = useSession();
  const accountId = user?.id ?? '';
  const allows = useAllows();
  const queryClient = useQueryClient();
  const { takePhoto } = usePhotoPicker();
  const worksites = (useWorksites(accountId).data?.value ?? []).filter((worksite) => allows(Permission.EXPENSE_RECORD, worksite.id));

  const [amount, setAmount] = useState('');
  const [type, setType] = useState<ExpenseType | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [paidFrom, setPaidFrom] = useState(ExpensePaidFrom.WORKSITE_CASH);
  const [daysBack, setDaysBack] = useState<0 | 1>(0);
  const [label, setLabel] = useState('');
  const [supplier, setSupplier] = useState('');
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<IExpense | null>(null);
  const [clientId, setClientId] = useState(() => randomUUID());
  // Once a send was tried, the key may be recorded already: its worksite is fixed — another one is another entry.
  const [locked, setLocked] = useState<string | null>(null);
  // The receipt already sent for this photo: a retry does not send it twice.
  const uploaded = useRef<{ uri: string; worksiteId: string; id: string } | null>(null);
  const kept = useRef<string | null>(null);
  useEffect(() => {
    kept.current = photo?.uri ?? null;
  }, [photo]);
  // Leaving the form: the prepared photo goes too.
  useEffect(() => () => void (kept.current && discardFile(kept.current)), []);

  // Locked after a try: the worksite shown, whatever the list does next.
  const worksiteId = locked ?? chosen ?? worksites[0]?.id ?? null;
  const millimes = expenseAmountOf(amount);
  const field = [styles.field, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surfaceRaised }];

  const record = useMutation({
    mutationFn: async (target: string) => {
      // Sent for this account only: a switch meanwhile stops it, never sends it with the next one's token.
      const ticket = writeTicket();
      if (!ticket) {
        throw new Error('Writes stopped');
      }
      let receiptFileId: string | null = null;
      if (photo) {
        // A file belongs to its worksite: another one chosen since, it goes up again.
        if (uploaded.current?.uri !== photo.uri || uploaded.current.worksiteId !== target) {
          uploaded.current = { uri: photo.uri, worksiteId: target, id: await uploadReceipt(target, photo, ticket.signal) };
        }
        receiptFileId = uploaded.current.id;
      }
      if (!stillOpen(ticket)) {
        throw new Error('Writes stopped');
      }
      return recordExpense(target, {
        clientId,
        type: type!,
        amount: millimes!,
        spentOn: dayOf(new Date(), daysBack),
        label: label.trim() || null,
        supplier: supplier.trim() || null,
        paidFrom,
        receiptFileId,
      }, ticket.signal);
    },
    onSuccess: (expense, target) => {
      if (photo) discardFile(photo.uri);
      setPhoto(null);
      uploaded.current = null;
      setSaved(expense);
      void queryClient.invalidateQueries({ queryKey: expenseKeys.mine(accountId, target) });
    },
    onError: (failure) => setError(expenseError(failure)),
  });

  const submit = () => {
    setError(null);
    const missing = millimes === null ? 'amount' : !type ? 'type' : !worksiteId ? 'worksite' : null;
    if (missing) {
      setError(`expense.errors.${missing}`);
      return;
    }
    setLocked(worksiteId);
    record.mutate(worksiteId!);
  };

  /** Another entry: a new key, no photo, any worksite. */
  const again = () => {
    setSaved(null);
    setError(null);
    setAmount('');
    setType(null);
    setLabel('');
    setSupplier('');
    if (photo) discardFile(photo.uri);
    setPhoto(null);
    uploaded.current = null;
    setLocked(null);
    setClientId(randomUUID());
  };

  if (saved) {
    return (
      <Screen edges={['bottom']}>
        <View style={[styles.box, { backgroundColor: colors.successSubtle, flexDirection: 'row', gap: space.sm }]}>
          <CircleCheck size={20} color={colors.successOnSubtle} />
          <AppText style={{ color: colors.successOnSubtle, fontWeight: '600', flex: 1 }}>
            {t('expense.saved', { amount: formatAmount(saved.amount, 3), type: EXPENSE_TYPE_LABELS[saved.type][locale] })}
          </AppText>
        </View>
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
          <AppText variant="small">{millimes === null ? t('expense.amountHint') : t('expense.recognized', { amount: formatAmount(millimes, 3) })}</AppText>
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
                  setError(null);
                }}
                style={[
                  styles.tile,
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
            {worksites
              .filter((worksite) => locked === null || worksite.id === locked)
              .map((worksite) => (
                <Chip key={worksite.id} on={worksiteId === worksite.id} label={worksite.name} onPress={() => setChosen(worksite.id)} />
              ))}
          </View>
        )}
        <AppText variant="muted">{t('expense.when')}</AppText>
        <View style={styles.wrap}>
          <Chip on={daysBack === 0} label={t('expense.today')} onPress={() => setDaysBack(0)} />
          <Chip on={daysBack === 1} label={t('expense.yesterday')} onPress={() => setDaysBack(1)} />
        </View>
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
            {photo ? <Image source={{ uri: photo.uri }} style={StyleSheet.absoluteFill} accessibilityLabel={t('expense.receipt')} /> : <Camera size={24} color={colors.fgMuted} />}
          </View>
          <View style={{ flex: 1 }}>
            <AppText style={{ fontWeight: '600' }}>{t('expense.receipt')}</AppText>
            <AppText variant="muted">{photo ? t('expense.receiptTaken') : t('expense.receiptHint')}</AppText>
          </View>
          <Button
            onPress={async () => {
              const [taken] = await takePhoto();
              if (taken) {
                let prepared: PreparedPhoto;
                try {
                  prepared = await preparePhoto(taken);
                } finally {
                  // The camera's original carries its EXIF: gone, prepared or not.
                  discardFile(taken.uri);
                }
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
          {/* The key names another entry: a new key, and the same form sent again. */}
          {locked && <Button onPress={again}>{t('expense.another')}</Button>}
          {error === 'expense.errors.clientIdTaken' && (
            <Button
              onPress={() => {
                setClientId(randomUUID());
                setError(null);
              }}
            >
              {t('expense.restart')}
            </Button>
          )}
        </View>
      )}
      <Button variant="primary" style={{ minHeight: 52 }} disabled={record.isPending} onPress={submit}>
        {record.isPending ? t('expense.sending') : t('expense.submit')}
      </Button>
      {worksiteId && <MyExpenses accountId={accountId} worksiteId={worksiteId} />}
    </Screen>
  );
}

/** The person's own last expenses there: online only, held in memory a minute, never on the phone. */
function MyExpenses({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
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
          <AppText style={{ flex: 1, textDecorationLine: expense.cancelledAt ? 'line-through' : 'none' }}>
            {EXPENSE_TYPE_LABELS[expense.type][locale]} · {expense.spentOn}
          </AppText>
          <AppText style={{ fontWeight: '600', color: expense.cancelledAt ? colors.fgMuted : colors.fg }}>
            {expense.cancelledAt ? t('expense.cancelled') : formatAmount(expense.amount, 3)}
          </AppText>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  amount: { minWidth: 80, flexShrink: 1, fontSize: 40, fontWeight: '800', textAlign: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: '31.5%', height: 84, borderRadius: radius.surface, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  field: { borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: text.md, minHeight: 44 },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  preview: { width: 60, height: 60, borderRadius: radius.control, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  box: { padding: space.md, borderRadius: radius.control },
});
