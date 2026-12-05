import { router } from 'expo-router';
import { BrickWall, Camera, CircleCheck, Ellipsis, Fuel, Truck, UserRound, Wrench } from 'lucide-react-native';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { WORKSITES } from '@/preview';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space, text } from '@/shared/theme/tokens';
import { formatAmount, parseAmount } from '@/shared/lib/format';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { AppText, Button, Card, Chip, PreviewBanner, Screen } from '@/shared/ui/kit';
import {
  CATEGORIES,
  categoryLabel,
  EXPENSE_ERRORS,
  PAID_FROM,
  validateExpense,
  type Category,
  type ExpenseError,
  type PaidFrom,
} from '../model/expense';

const ICONS: Record<Category, typeof Fuel> = {
  fuel: Fuel,
  materials: BrickWall,
  rental: Truck,
  advance: UserRound,
  repair: Wrench,
  other: Ellipsis,
};

/** An expense in four taps: the amount, big, then what for, where, who paid — and the receipt as a photo. */
export function ExpenseScreen() {
  const colors = useColors();
  const { takePhoto } = usePhotoPicker();
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<Category | null>(null);
  const [worksiteId, setWorksiteId] = useState<string | null>(WORKSITES[0]?.id ?? null);
  const [paidFrom, setPaidFrom] = useState<PaidFrom>('worksiteCash');
  const [receipt, setReceipt] = useState<string | null>(null);
  const [error, setError] = useState<ExpenseError | null>(null);
  const [saved, setSaved] = useState<number | null>(null);

  const submit = () => {
    const problem = validateExpense({ amount, category, worksiteId });
    setError(problem);
    setSaved(problem === null ? parseAmount(amount) : null);
  };

  if (saved !== null && category) {
    return (
      <Screen edges={['bottom']}>
        <View style={[styles.box, { backgroundColor: colors.successSubtle, flexDirection: 'row', gap: space.sm }]}>
          <CircleCheck size={20} color={colors.successOnSubtle} />
          <AppText style={{ color: colors.successOnSubtle, fontWeight: '600', flex: 1 }}>
            Dépense de {formatAmount(saved, 3)} enregistrée : {categoryLabel(category)}.
          </AppText>
        </View>
        <AppText variant="muted">C&apos;est un exemple : elle ne comptera dans les coûts qu&apos;une fois l&apos;API branchée.</AppText>
        <Button variant="primary" onPress={() => router.back()}>
          Retour
        </Button>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <PreviewBanner>La dépense n&apos;est pas encore enregistrée.</PreviewBanner>
      <Card style={{ padding: space.xl, alignItems: 'center', gap: 4 }}>
        <AppText variant="muted">Montant</AppText>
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
            accessibilityLabel="Montant"
            style={[styles.amount, { color: colors.fg }]}
          />
          <AppText style={{ fontSize: text.xl, fontWeight: '700', color: colors.fgMuted }}>DT</AppText>
        </View>
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="title">C&apos;est pour quoi ?</AppText>
        <View style={styles.tiles}>
          {CATEGORIES.map(({ key, label }) => {
            const Icon = ICONS[key];
            const on = category === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  setCategory(key);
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
                  {label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">Chantier</AppText>
        <View style={styles.wrap}>
          {WORKSITES.map((worksite) => (
            <Chip key={worksite.id} on={worksiteId === worksite.id} label={worksite.name} onPress={() => setWorksiteId(worksite.id)} />
          ))}
        </View>
        <AppText variant="muted">Payé avec</AppText>
        <View style={styles.wrap}>
          {PAID_FROM.map(({ key, label }) => (
            <Chip key={key} on={paidFrom === key} label={label} onPress={() => setPaidFrom(key)} />
          ))}
        </View>
        <View style={[styles.receipt, { borderTopColor: colors.border }]}>
          <View style={[styles.preview, { backgroundColor: colors.surfaceMuted }]}>
            {receipt ? (
              <Image source={{ uri: receipt }} style={StyleSheet.absoluteFill} accessibilityLabel="Photo du reçu" />
            ) : (
              <Camera size={24} color={colors.fgMuted} />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <AppText style={{ fontWeight: '600' }}>Photo du reçu</AppText>
            <AppText variant="muted">{receipt ? 'Reçu photographié' : 'Plutôt qu’un reçu à recopier'}</AppText>
          </View>
          <Button
            onPress={async () => {
              const [photo] = await takePhoto();
              if (photo) {
                setReceipt(photo.uri);
              }
            }}
          >
            {receipt ? 'Refaire' : 'Prendre'}
          </Button>
        </View>
      </Card>

      {error && (
        <View accessibilityRole="alert" style={[styles.box, { backgroundColor: colors.dangerSubtle }]}>
          <AppText style={{ color: colors.dangerOnSubtle }}>{EXPENSE_ERRORS[error]}</AppText>
        </View>
      )}
      <Button variant="primary" style={{ minHeight: 52 }} onPress={submit}>
        Enregistrer la dépense
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Shrinks before the « DT » does: a wide field pushed the currency off screen.
  amount: { minWidth: 80, flexShrink: 1, fontSize: 40, fontWeight: '800', textAlign: 'right' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { width: '31.5%', height: 84, borderRadius: radius.surface, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  preview: { width: 60, height: 60, borderRadius: radius.control, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  box: { padding: space.md, borderRadius: radius.control },
});
