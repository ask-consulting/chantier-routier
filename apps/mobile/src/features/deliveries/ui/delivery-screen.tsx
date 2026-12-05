import { router } from 'expo-router';
import { Camera, CircleCheck, TriangleAlert } from 'lucide-react-native';
import { useState } from 'react';
import { Image, StyleSheet, TextInput, View } from 'react-native';
import { WORKSITES, type DemoOrder } from '@/preview';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Chip, PreviewBanner, Screen } from '@/shared/ui/kit';
import {
  DELIVERY_ERRORS,
  formatQuantity,
  ordersFor,
  previewLine,
  remainingOf,
  validateDelivery,
  type DeliveryError,
} from '../model/delivery';

/**
 * A truck at the gate: which order it brings, how much of each line came off
 * it, and the supplier's note as a photo. Quantities only — the one who counts
 * is often the one who does not see the prices.
 */
export function DeliveryScreen() {
  const colors = useColors();
  const { takePhoto } = usePhotoPicker();
  const [worksiteId, setWorksiteId] = useState<string | null>(WORKSITES[0]?.id ?? null);
  const orders = ordersFor(worksiteId);
  const [order, setOrder] = useState<DemoOrder | null>(orders[0] ?? null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [noteNumber, setNoteNumber] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<DeliveryError | null>(null);
  const [saved, setSaved] = useState(false);

  const choose = (next: DemoOrder | null) => {
    setOrder(next);
    setQuantities({});
    setError(null);
  };

  const submit = () => {
    const problem = validateDelivery(order, quantities);
    setError(problem);
    setSaved(problem === null);
  };

  if (saved && order) {
    return (
      <Screen edges={['bottom']}>
        <View style={[styles.box, { backgroundColor: colors.successSubtle, flexDirection: 'row', gap: space.sm }]}>
          <CircleCheck size={20} color={colors.successOnSubtle} />
          <AppText style={{ color: colors.successOnSubtle, fontWeight: '600', flex: 1 }}>
            Livraison de {order.supplier} reçue contre {order.reference}.
          </AppText>
        </View>
        <AppText variant="muted">C&apos;est un exemple : elle ne comptera qu&apos;une fois l&apos;API branchée.</AppText>
        <Button variant="primary" onPress={() => router.back()}>
          Retour
        </Button>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <PreviewBanner>La livraison n&apos;est pas encore enregistrée.</PreviewBanner>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">Chantier</AppText>
        <View style={styles.wrap}>
          {WORKSITES.map((worksite) => (
            <Chip
              key={worksite.id}
              on={worksiteId === worksite.id}
              label={worksite.name}
              onPress={() => {
                setWorksiteId(worksite.id);
                choose(ordersFor(worksite.id)[0] ?? null);
              }}
            />
          ))}
        </View>
        <AppText variant="title">Quelle commande arrive ?</AppText>
        {orders.length === 0 && <AppText variant="muted">Aucune commande attendue sur ce chantier.</AppText>}
        <View style={styles.wrap}>
          {orders.map((candidate) => (
            <Chip
              key={candidate.id}
              on={order?.id === candidate.id}
              label={`${candidate.reference} · ${candidate.supplier}`}
              onPress={() => choose(candidate)}
            />
          ))}
        </View>
        {order && <AppText variant="muted">Attendue le {order.expected}</AppText>}
      </Card>

      {order && (
        <Card style={{ padding: space.lg, gap: space.md }}>
          <AppText variant="title">Ce qui est descendu du camion</AppText>
          <AppText variant="muted">Une ligne laissée vide n&apos;est pas arrivée.</AppText>
          <Button
            onPress={() => {
              setQuantities(remainingOf(order));
              setError(null);
            }}
          >
            Tout le reste est arrivé
          </Button>
          {order.lines.map((line) => {
            const typed = quantities[line.id] ?? '';
            const preview = previewLine(line, typed);
            return (
              <View key={line.id} style={[styles.line, { borderTopColor: colors.border }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText style={{ fontWeight: '600' }}>{line.label}</AppText>
                  <AppText variant="muted">
                    Commandé {formatQuantity(line.ordered)} {line.unit} · déjà reçu {formatQuantity(line.delivered)} {line.unit}
                  </AppText>
                  {preview.status === 'over' && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <TriangleAlert size={14} color={colors.signalOnSubtle} />
                      <Badge tone="signal">Plus que commandé</Badge>
                    </View>
                  )}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                  <TextInput
                    value={typed}
                    onChangeText={(value) => {
                      setQuantities((current) => ({ ...current, [line.id]: value }));
                      setError(null);
                    }}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    placeholderTextColor={colors.fgSubtle}
                    accessibilityLabel={`Quantité reçue : ${line.label}`}
                    style={[styles.quantity, { color: colors.fg, borderColor: colors.border }]}
                  />
                  <AppText variant="muted">{line.unit}</AppText>
                </View>
              </View>
            );
          })}
        </Card>
      )}

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">N° du bon de livraison</AppText>
        <TextInput
          value={noteNumber}
          onChangeText={setNoteNumber}
          placeholder="BL 004512"
          placeholderTextColor={colors.fgSubtle}
          accessibilityLabel="Numéro du bon de livraison"
          style={[styles.field, { color: colors.fg, borderColor: colors.border }]}
        />
        <View style={[styles.note, { borderTopColor: colors.border }]}>
          <View style={[styles.preview, { backgroundColor: colors.surfaceMuted }]}>
            {note ? (
              <Image source={{ uri: note }} style={StyleSheet.absoluteFill} accessibilityLabel="Photo du bon" />
            ) : (
              <Camera size={24} color={colors.fgMuted} />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <AppText style={{ fontWeight: '600' }}>Photo du bon</AppText>
            <AppText variant="muted">{note ? 'Bon photographié' : 'La preuve de ce qui est arrivé'}</AppText>
          </View>
          <Button
            onPress={async () => {
              const [photo] = await takePhoto();
              if (photo) {
                setNote(photo.uri);
              }
            }}
          >
            {note ? 'Refaire' : 'Prendre'}
          </Button>
        </View>
      </Card>

      {error && (
        <View accessibilityRole="alert" style={[styles.box, { backgroundColor: colors.dangerSubtle }]}>
          <AppText style={{ color: colors.dangerOnSubtle }}>{DELIVERY_ERRORS[error]}</AppText>
        </View>
      )}
      <Button variant="primary" style={{ minHeight: 52 }} onPress={submit}>
        Enregistrer la livraison
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  quantity: { minWidth: 72, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.sm, fontSize: 18, fontWeight: '700', textAlign: 'right' },
  field: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.sm, fontSize: 16 },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  preview: { width: 60, height: 60, borderRadius: radius.control, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  box: { padding: space.md, borderRadius: radius.control },
});
