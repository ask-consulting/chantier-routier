import { ApiError, Permission, type IDelivery } from '@chantia/shared';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { Camera, CircleCheck, TriangleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';
import { siteDay } from '@/features/attendance/model/attendance';
import { keptSaid } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { RightsPending } from '@/features/session/rights-pending';
import { useAccessKnown, usePermission } from '@/features/session/use-permission';
import { useWorksites } from '@/features/worksites/queries';
import { useOneEntry } from '@/shared/lib/use-one-entry';
import { useKeptWords } from '@/shared/offline/not-kept';
import { NetworkError } from '@/shared/api/http-client';
import { useI18n } from '@/shared/i18n/i18n-provider';
import type { PreparedPhoto } from '@/shared/lib/prepare-photo';
import { worksiteLabels } from '@/shared/lib/same-names';
import { useFormPhotos } from '@/shared/lib/use-form-photos';
import { usePreparePhoto } from '@/shared/lib/use-prepare-photo';
import { discardFile } from '@/shared/offline/photo-store';
import { usePhotoPicker } from '@/shared/lib/use-photo-picker';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Badge, Button, Card, Chip, Notice, Screen } from '@/shared/ui/kit';
import { useTextRoom } from '@/shared/ui/text-room';
import { TakenPhoto } from '@/shared/ui/taken-photo';
import { RemotePhoto } from '@/shared/ui/remote-photo';
import {
  deliveryOf,
  amountOf,
  lineName,
  previewLine,
  remainingOf,
  validateDelivery,
  type DeliveryError,
  type ReceivableOrder,
} from '../model/delivery';
import { useDeliveryQueue } from '../offline/queue-provider';
import { refusalKey, type QueuedReception } from '../offline/queue';
import { isGone, useLastWorksite, useNoteLink, useReceivableOrders, useRecentDeliveries } from '../queries';

/**
 * A truck at the gate: which order it brings, how much of each line came off
 * it, and the supplier's note as a photo. Quantities only — the one who counts
 * is often the one who does not see the prices. With or without network: the
 * reception is kept on the phone and leaves as soon as it can.
 */
export function DeliveryScreen() {
  const { user } = useSession();
  return user ? <DeliveryOf accountId={user.id} /> : null;
}

/**
 * Where a reception's form stands: nothing typed; something, which leaving
 * would lose; or given to the queue, its confirmation shown.
 */
type Stage = 'empty' | 'typed' | 'recorded';

/** Asks before what is typed is lost; runs `then` at once when nothing is. */
function useAskBeforeLosing(typed: boolean): (then: () => void) => void {
  const { t } = useI18n();
  return (then) => {
    if (!typed) {
      then();
      return;
    }
    Alert.alert(t('deliveries.leave.title'), t('deliveries.leave.said'), [
      { text: t('deliveries.leave.stay'), style: 'cancel' },
      { text: t('deliveries.leave.go'), style: 'destructive', onPress: then },
    ]);
  };
}

function DeliveryOf({ accountId }: { accountId: string }) {
  const { t } = useI18n();
  const worksites = useWorksites(accountId);
  const last = useLastWorksite(accountId);
  const { worksite: asked } = useLocalSearchParams<{ worksite?: string }>();
  const [chosen, setChosen] = useState<string | null>(null);
  const [typed, setTyped] = useState(false);
  const askBeforeLosing = useAskBeforeLosing(typed);
  // « Back », by the button or the gesture: the same question. The session's end is no « back »: it goes at once.
  usePreventRemove(typed, ({ repeat }) => askBeforeLosing(repeat));
  const list = worksites.data?.value ?? [];
  const known = (id: string | null | undefined) => (id && list.some((worksite) => worksite.id === id) ? id : null);
  const worksiteId = known(chosen) ?? known(asked) ?? known(last.data) ?? null;
  const onStage = useCallback(
    (stage: Stage) => {
      setTyped(stage === 'typed');
      // The worksite of an entry, or of its confirmation, is settled: the last one worked on may change meanwhile.
      if (stage !== 'empty') {
        setChosen(worksiteId);
      }
    },
    [worksiteId],
  );

  return (
    <Screen edges={['bottom']}>
      <Waiting />
      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">{t('deliveries.worksite')}</AppText>
        <View style={styles.wrap}>
          {list.map((worksite, index) => (
            <WorksiteChoice key={worksite.id} worksiteId={worksite.id} label={worksiteLabels(list)[index]!} on={worksiteId === worksite.id} onPress={() => worksite.id !== worksiteId && askBeforeLosing(() => setChosen(worksite.id))} />
          ))}
        </View>
        {worksites.isSuccess && list.length === 0 && <AppText variant="muted">{t('deliveries.noWorksite')}</AppText>}
        {worksiteId === null && list.length > 0 && <AppText variant="muted">{t('deliveries.chooseWorksite')}</AppText>}
      </Card>
      {worksiteId !== null && <Reception key={worksiteId} accountId={accountId} worksiteId={worksiteId} askBeforeLosing={askBeforeLosing} onStage={onStage} />}
    </Screen>
  );
}

/** A worksite where the person receives deliveries; nothing where they do not. */
function WorksiteChoice({ worksiteId, label, on, onPress }: { worksiteId: string; label: string; on: boolean; onPress: () => void }) {
  const receives = usePermission(Permission.DELIVERY_RECORD, worksiteId);
  return receives ? <Chip on={on} label={label} onPress={onPress} /> : null;
}

function Reception({
  accountId,
  worksiteId,
  askBeforeLosing,
  onStage,
}: {
  accountId: string;
  worksiteId: string;
  askBeforeLosing: (then: () => void) => void;
  onStage: (stage: Stage) => void;
}) {
  const { t, locale } = useI18n();
  const access = useAccessKnown();
  const receives = usePermission(Permission.DELIVERY_RECORD, worksiteId);
  const reads = usePermission(Permission.PURCHASE_READ, worksiteId);
  const orders = useReceivableOrders(accountId, worksiteId, receives && reads);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  // The order something was typed on, or just received: the form stays on it, whatever the list read again says.
  const [held, setHeld] = useState<ReceivableOrder | null>(null);
  const onOrderStage = useCallback(
    (stage: Stage, on: ReceivableOrder) => {
      setHeld(stage === 'empty' ? null : on);
      onStage(stage);
    },
    [onStage],
  );

  if (access.state !== 'known') {
    return <RightsPending access={access} loading="deliveries.loading" failed="deliveries.failed" />;
  }
  if (!receives || !reads) {
    return <AppText variant="muted">{t('deliveries.notAllowed')}</AppText>;
  }
  if (orders.isPending) {
    return <AppText variant="muted">{t('deliveries.loading')}</AppText>;
  }
  // Failed once they were read: the last ones stay, and what is typed with them — unless the answer is no.
  const refused = orders.error instanceof ApiError && (orders.error.status === 403 || orders.error.status === 404);
  if (!orders.data || refused) {
    return (
      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">{orders.error instanceof NetworkError ? t('deliveries.offline') : t('deliveries.failed')}</AppText>
        <Button onPress={() => void orders.refetch()}>{t('deliveries.retry')}</Button>
      </Card>
    );
  }

  const list = orders.data.value;
  const inList = (id: string | null | undefined) => list.find((candidate) => candidate.id === id);
  const order = inList(held?.id) ?? held ?? inList(orderId) ?? list[0] ?? null;
  return (
    <>
      {orders.isError && (
        <Card style={{ padding: space.lg, gap: space.md }}>
          <AppText variant="muted">{t('deliveries.notReadAgain')}</AppText>
          <Button onPress={() => void orders.refetch()}>{t('deliveries.retry')}</Button>
        </Card>
      )}
      {orders.data.keptAt !== null && <Notice>{keptSaid(t, 'deliveries', orders.data.keptAt, locale)}</Notice>}
      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="title">{t('deliveries.whichOrder')}</AppText>
        {list.length === 0 && <AppText variant="muted">{t('deliveries.noOrder')}</AppText>}
        <View style={styles.wrap}>
          {list.map((candidate) => (
            <Chip
              key={candidate.id}
              on={order?.id === candidate.id}
              label={`${candidate.reference} · ${candidate.supplierName}`}
              onPress={() =>
                candidate.id !== order?.id &&
                askBeforeLosing(() => {
                  setHeld(null);
                  setOrderId(candidate.id);
                })
              }
            />
          ))}
        </View>
        {order && (
          <AppText variant="muted">{order.expectedOn ? t('deliveries.expectedOn', { date: order.expectedOn }) : t('deliveries.noDate')}</AppText>
        )}
      </Card>
      {order && (
        <OrderForm
          key={`${order.id}-${round}`}
          worksiteId={worksiteId}
          order={order}
          gone={!inList(order.id)}
          onStage={onOrderStage}
          onAnother={() => setRound((current) => current + 1)}
        />
      )}
      <RecentDeliveries accountId={accountId} worksiteId={worksiteId} />
    </>
  );
}

function OrderForm({
  worksiteId,
  order,
  gone,
  onStage,
  onAnother,
}: {
  worksiteId: string;
  order: ReceivableOrder;
  /** No longer among the orders expected, as last read. */
  gone: boolean;
  onStage: (stage: Stage, order: ReceivableOrder) => void;
  onAnother: () => void;
}) {
  const room = useTextRoom();
  const colors = useColors();
  const words = useKeptWords('deliveries');
  const { t, locale } = useI18n();
  const { takePhoto } = usePhotoPicker();
  const prepare = usePreparePhoto();
  const queue = useDeliveryQueue();
  const { busy: keeping, once } = useOneEntry();
  const [notKept, setNotKept] = useState(false);
  const [received, setReceived] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [noteNumber, setNoteNumber] = useState('');
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const handOver = useFormPhotos(photo ? [photo] : []);
  const [error, setError] = useState<DeliveryError | null>(null);
  // This reception's key: every try of it carries the same one.
  const [clientId] = useState(() => randomUUID());
  const typed = photo !== null || noteNumber.trim() !== '' || Object.values(quantities).some((value) => value.trim() !== '');
  // On its way to the queue: nothing more to lose, unless the phone cannot take it.
  const stage: Stage = received || keeping ? 'recorded' : typed ? 'typed' : 'empty';
  useEffect(() => {
    onStage(stage, order);
    return () => onStage('empty', order);
  }, [onStage, stage, order]);

  const unit = (value: string) => t(`units.${value}`);
  const submit = () => {
    const problem = validateDelivery(order, quantities);
    setError(problem);
    if (problem !== null) {
      return;
    }
    const lines = deliveryOf(order, quantities, siteDay(), noteNumber, null, clientId).lines.map((line) => {
      const of = order.lines.find((candidate) => candidate.id === line.orderLineId)!;
      return { ...line, name: lineName(of, locale), unit: of.unit };
    });
    const number = noteNumber.trim();
    setNotKept(false);
    void once(() =>
      handOver(() =>
        queue.receive(
          {
            key: clientId,
            worksiteId,
            orderId: order.id,
            orderReference: order.reference,
            supplierName: order.supplierName,
            deliveredOn: siteDay(),
            lines,
            ...(number ? { noteNumber: number } : {}),
          },
          photo?.uri ?? null,
        ),
      )
        .then(
          () => setReceived(true),
          () => setNotKept(true),
        ),
    );
  };

  if (received) {
    const sent = queue.sent.has(clientId);
    const held = queue.receptions.find((reception) => reception.key === clientId);
    return (
      <Card style={{ padding: space.lg, gap: space.md }}>
        <View accessibilityRole="alert" style={[styles.box, { backgroundColor: sent ? colors.successSubtle : colors.surfaceMuted, flexDirection: 'row', gap: space.sm }]}>
          <CircleCheck size={20} color={sent ? colors.successOnSubtle : colors.fgMuted} />
          <AppText style={{ color: sent ? colors.successOnSubtle : colors.fg, fontWeight: '600', flex: 1 }}>
            {sent
              ? t('deliveries.done', { supplier: order.supplierName, reference: order.reference })
              : held
                ? t(stateOf(held, words))
                : t('deliveries.state.waiting')}
          </AppText>
        </View>
        <Button onPress={onAnother}>{t('deliveries.another')}</Button>
        <Button variant="primary" onPress={() => router.back()}>
          {t('deliveries.back')}
        </Button>
      </Card>
    );
  }

  return (
    <>
      <Card style={{ padding: space.lg, gap: space.md }}>
        {gone && <AppText style={{ color: colors.signalOnSubtle }}>{t('deliveries.noLonger')}</AppText>}
        <AppText variant="title">{t('deliveries.unloaded')}</AppText>
        <AppText variant="muted">{t('deliveries.emptyLine')}</AppText>
        <Button
          onPress={() => {
            setQuantities(remainingOf(order));
            setError(null);
          }}
        >
          {t('deliveries.allTheRest')}
        </Button>
        {order.lines.map((line) => {
          const typed = quantities[line.id] ?? '';
          const preview = previewLine(line, typed);
          const name = lineName(line, locale);
          return (
            <View key={line.id} style={[styles.line, { borderTopColor: colors.border }]}>
              <View style={[room(100), { gap: 2 }]}>
                <AppText style={{ fontWeight: '600' }}>{name}</AppText>
                <AppText variant="muted">
                  {t('deliveries.orderedSoFar', {
                    ordered: amountOf(line.receipt.ordered, line.unit, t),
                    delivered: amountOf(line.receipt.delivered, line.unit, t),
                  })}
                </AppText>
                {preview.status === 'over' && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <TriangleAlert size={14} color={colors.signalOnSubtle} />
                    <Badge tone="signal">{t('deliveries.over')}</Badge>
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
                  accessibilityLabel={t('deliveries.quantityOf', { name })}
                  style={[styles.quantity, { color: colors.fg, borderColor: colors.border }]}
                />
                <AppText variant="muted">{unit(line.unit)}</AppText>
              </View>
            </View>
          );
        })}
      </Card>

      <Card style={{ padding: space.lg, gap: space.md }}>
        <AppText variant="muted">{t('deliveries.noteNumber')}</AppText>
        <TextInput
          value={noteNumber}
          onChangeText={setNoteNumber}
          placeholder={t('deliveries.noteNumberExample')}
          placeholderTextColor={colors.fgSubtle}
          accessibilityLabel={t('deliveries.noteNumber')}
          style={[styles.field, { color: colors.fg, borderColor: colors.border }]}
        />
        <View style={[styles.note, { borderTopColor: colors.border }]}>
          <View style={[styles.preview, { backgroundColor: colors.surfaceMuted }]}>
            {photo ? (
              <TakenPhoto photo={photo} style={StyleSheet.absoluteFill} label={t('deliveries.notePhoto')} />
            ) : (
              <Camera size={24} color={colors.fgMuted} />
            )}
          </View>
          <View style={room(80)}>
            <AppText style={{ fontWeight: '600' }}>{t('deliveries.notePhoto')}</AppText>
            <AppText variant="muted">{photo ? t('deliveries.notePhotoTaken') : t('deliveries.notePhotoHint')}</AppText>
          </View>
          <Button
            disabled={keeping}
            onPress={async () => {
              const [taken] = await takePhoto();
              const prepared = taken && (await prepare(taken));
              if (prepared) {
                // The photo it replaces leaves the caches: one note, one copy.
                if (photo && photo.uri !== prepared.uri) {
                  discardFile(photo.uri);
                }
                setPhoto(prepared);
              }
            }}
          >
            {photo ? t('deliveries.retake') : t('deliveries.take')}
          </Button>
        </View>
      </Card>

      {(error || notKept) && (
        <View accessibilityRole="alert" style={[styles.box, { backgroundColor: colors.dangerSubtle }]}>
          <AppText style={{ color: colors.dangerOnSubtle }}>{error ? t(`deliveries.errors.${error}`) : t('deliveries.notKept')}</AppText>
        </View>
      )}
      <Button variant="primary" style={{ minHeight: 52 }} disabled={keeping} onPress={submit}>
        {keeping ? t('deliveries.saving') : t('deliveries.save')}
      </Button>
    </>
  );
}

/** Where a reception waiting on the phone stands, in words. */
function stateOf(reception: QueuedReception, words: (key: string) => string): string {
  if (reception.refused) {
    return refusalKey(reception.refused);
  }
  return reception.photoLost ? 'deliveries.state.photoLost' : words('deliveries.state.waiting');
}

/** The receptions waiting on the phone, every worksite's: each with what can be done about it. */
function Waiting() {
  const { t } = useI18n();
  const { takePhoto } = usePhotoPicker();
  const prepare = usePreparePhoto();
  const words = useKeptWords('deliveries');
  const { receptions, discard, retry, retakePhoto, sendWithoutPhoto } = useDeliveryQueue();
  if (receptions.length === 0) {
    return null;
  }
  return (
    <Card style={{ padding: space.lg, gap: space.md }}>
      <AppText variant="title">{t('deliveries.waitingTitle', { count: receptions.length })}</AppText>
      {receptions.map((reception) => (
        <View key={reception.key} style={{ gap: space.xs }}>
          <AppText style={{ fontWeight: '600' }}>{`${reception.deliveredOn} · ${reception.orderReference} · ${reception.supplierName}`}</AppText>
          <AppText variant="muted">{t(stateOf(reception, words))}</AppText>
          <View style={styles.wrap}>
            {reception.refused === 'space' && (
              <>
                <Button onPress={() => retry(reception.key)}>{t('storageFull.retry')}</Button>
                <Button onPress={() => sendWithoutPhoto(reception.key)}>{t('deliveries.sendWithoutPhoto')}</Button>
              </>
            )}
            {reception.photoLost && (
              <>
                <Button
                  onPress={async () => {
                    const [taken] = await takePhoto();
                    const prepared = taken && (await prepare(taken));
                    if (prepared) {
                      // Moved onto the row — or gone: nobody else holds it.
                      await retakePhoto(reception.key, prepared.uri).catch(() => discardFile(prepared.uri));
                    }
                  }}
                >
                  {t('deliveries.retakeLost')}
                </Button>
                <Button onPress={() => sendWithoutPhoto(reception.key)}>{t('deliveries.sendWithoutPhoto')}</Button>
              </>
            )}
            <Button onPress={() => discard(reception.key)} accessibilityLabel={t('deliveries.discardLabel', { reference: reception.orderReference })}>
              {t('deliveries.discard')}
            </Button>
          </View>
        </View>
      ))}
    </Card>
  );
}

/** The last deliveries of the worksite; a note's photo only when asked, through a link of a few minutes. */
function RecentDeliveries({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const { t } = useI18n();
  const recent = useRecentDeliveries(accountId, worksiteId, true);
  const [shown, setShown] = useState<string | null>(null);
  if (!recent.isSuccess) {
    return null;
  }
  return (
    <Card style={{ padding: space.lg, gap: space.md }}>
      <AppText variant="title">{t('deliveries.recent')}</AppText>
      {recent.data.length === 0 && <AppText variant="muted">{t('deliveries.noRecent')}</AppText>}
      {recent.data.slice(0, 5).map((delivery) => (
        <View key={delivery.id} style={{ gap: space.xs }}>
          <AppText style={{ fontWeight: '600' }}>{`${delivery.deliveredOn} · ${delivery.supplierName}`}</AppText>
          <AppText variant="muted">
            {`${delivery.orderReference} · ${t('deliveries.lines', { count: delivery.lines.length })}`}
            {delivery.noteNumber ? ` · ${delivery.noteNumber}` : ''}
          </AppText>
          {delivery.hasNotePhoto &&
            (shown === delivery.id ? (
              <NotePhoto accountId={accountId} delivery={delivery} />
            ) : (
              <Button onPress={() => setShown(delivery.id)}>{t('deliveries.showNote')}</Button>
            ))}
        </View>
      ))}
    </Card>
  );
}

/** Never cached by the image layer either: the photo is read for as long as it is shown. */
function NotePhoto({ accountId, delivery }: { accountId: string; delivery: IDelivery }) {
  const colors = useColors();
  const { t } = useI18n();
  const link = useNoteLink(accountId, delivery.id);
  if (link.isError) {
    // Gone: said once, nothing to retry. Anything else (network, server): offered again.
    return isGone(link.error) ? (
      <AppText variant="muted">{t('deliveries.noteGone')}</AppText>
    ) : (
      <View style={{ gap: space.xs }}>
        <AppText variant="muted">{t('deliveries.noteFailed')}</AppText>
        <Button onPress={() => void link.refetch()}>{t('deliveries.retry')}</Button>
      </View>
    );
  }
  if (!link.isSuccess) {
    // Asked, again too: an empty space would read as nothing coming.
    return <AppText variant="muted">{t('deliveries.noteLoading')}</AppText>;
  }
  return (
    <RemotePhoto
      url={link.data}
      contentFit="contain"
      label={t('deliveries.noteAlt', { reference: delivery.orderReference })}
      style={[styles.notePhoto, { backgroundColor: colors.surfaceMuted }]}
    />
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  quantity: {
    minWidth: 72,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.control,
    padding: space.sm,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'auto',
  },
  field: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.control, padding: space.sm, fontSize: 16, textAlign: 'auto' },
  note: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md },
  preview: { width: 60, height: 60, borderRadius: radius.control, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  notePhoto: { width: '100%', aspectRatio: 3 / 4, borderRadius: radius.control },
  box: { padding: space.md, borderRadius: radius.control },
});
