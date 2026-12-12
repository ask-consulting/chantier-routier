import { formatPk, Permission, type ILinearLayer, type IPkStretch } from '@chantia/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { usePermission } from '@/features/session/use-permission';
import { useOnline } from '@/shared/api/online';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { radius, space } from '@/shared/theme/tokens';
import { useColors } from '@/shared/theme/use-colors';
import { AppText, Button, Card } from '@/shared/ui/kit';
import { LINEAR_PAGE_SIZE, stretchOnLine } from '../model/linear';
import { useLinearView } from '../queries';

type T = (key: string, values?: Record<string, string | number>) => string;

/** A run of figures in an Arabic sentence: one piece, left to right. */
const ltr = (text: string) => `\u2066${text}\u2069`;
const stretchSaid = (stretch: IPkStretch) => ltr(`PK ${formatPk(stretch.startM)} → ${formatPk(stretch.endM)}`);
const metres = (value: number) => ltr(formatQuantity(value));

/** What a layer says, in words: its planned stretch, what is done of it, the entries placed nowhere. */
function layerSaid(layer: ILinearLayer, t: T): string {
  return [
    layer.planned ? t('contract.linear.planned', { stretch: stretchSaid(layer.planned) }) : t('contract.linear.noPlan'),
    layer.planned && layer.doneWithinPlannedMetres !== null
      ? t('contract.linear.donePlanned', { done: metres(layer.doneWithinPlannedMetres), planned: metres(layer.planned.endM - layer.planned.startM) })
      : t('contract.linear.done', { metres: metres(layer.doneMetres) }),
    layer.entriesWithoutPk > 0 ? t('contract.linear.withoutPk', { count: layer.entriesWithoutPk }) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
}

/** Under the market sheet: the road's layers — whoever reads the worksite and its schedule. */
export function LinearView({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const readsWorksite = usePermission(Permission.WORKSITE_READ, worksiteId);
  return readsWorksite ? <LinearCard accountId={accountId} worksiteId={worksiteId} /> : null;
}

/**
 * Along the road, layer by layer: the planned stretch outlined, what is done
 * filled, on one line from the worksite's first PK to its last. Metres only,
 * read online. The line runs from the origin left to right in Arabic too: it
 * is a plan of the road, not a sentence; its words are said beside it.
 */
function LinearCard({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const { t } = useI18n();
  const colors = useColors();
  const online = useOnline();
  const [page, setPage] = useState(1);
  const view = useLinearView(accountId, worksiteId, page);

  const said = !online
    ? t('contract.linear.online')
    : view.isError
      ? t('contract.linear.failed')
      : !view.data
        ? t('contract.linear.loading')
        : view.data.layers.length === 0 || view.data.extent === null
          ? t('contract.linear.empty')
          : null;
  const pages = view.data ? Math.max(1, Math.ceil(view.data.total / LINEAR_PAGE_SIZE)) : 1;
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('contract.linear.title')}</AppText>
      {said !== null || !view.data?.extent ? (
        <>
          <AppText variant="muted">{said}</AppText>
          {online && view.isError ? <Button onPress={() => void view.refetch()}>{t('worksites.retry')}</Button> : null}
        </>
      ) : (
        <>
          <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.key, { borderColor: colors.primary, borderWidth: 2 }]} />
            <AppText variant="small">{t('contract.linear.legendPlanned')}</AppText>
            <View style={[styles.key, { backgroundColor: colors.primary }]} />
            <AppText variant="small">{t('contract.linear.legendDone')}</AppText>
          </View>
          {view.data.layers.map((layer) => (
            <Layer key={layer.taskContractItemId} layer={layer} extent={view.data!.extent!} />
          ))}
          <View style={[styles.ends, { direction: 'ltr' }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <AppText variant="small">{t('contract.linear.pk', { pk: formatPk(view.data.extent.startM) })}</AppText>
            <AppText variant="small">{t('contract.linear.pk', { pk: formatPk(view.data.extent.endM) })}</AppText>
          </View>
          {pages > 1 ? (
            <View style={styles.pages}>
              <Button disabled={page <= 1} onPress={() => setPage((was) => was - 1)}>
                {t('contract.linear.previous')}
              </Button>
              <AppText variant="small">{t('contract.linear.page', { page, pages })}</AppText>
              <Button disabled={page >= pages} onPress={() => setPage((was) => was + 1)}>
                {t('contract.linear.next')}
              </Button>
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}

function Layer({ layer, extent }: { layer: ILinearLayer; extent: IPkStretch }) {
  const { t } = useI18n();
  const colors = useColors();
  const words = layerSaid(layer, t);
  const placed = (stretch: IPkStretch) => {
    // `start` on a line drawn left to right: the origin, in Arabic too.
    const { start, width } = stretchOnLine(stretch, extent);
    return { start: `${start}%` as const, width: `${width}%` as const };
  };
  return (
    // Read in one stretch: the item, its task, its words — the drawing itself is not read.
    <View accessible accessibilityLabel={`${layer.number} ${layer.label}, ${layer.taskLabel}, ${words.replace(/[\u2066-\u2069]/g, '')}`} style={{ gap: 4 }}>
      <AppText style={{ fontWeight: '600' }}>{`${layer.number} · \u2068${layer.label}\u2069`}</AppText>
      <AppText variant="small">{`\u2068${layer.taskLabel}\u2069`}</AppText>
      <View testID={`line-${layer.taskContractItemId}`} style={[styles.line, { backgroundColor: colors.surfaceMuted, direction: 'ltr' }]}>
        {layer.planned ? <View testID="planned" style={[styles.planned, { borderColor: colors.primary }, placed(layer.planned)]} /> : null}
        {layer.done.map((done) => (
          <View key={`${done.startM}-${done.endM}`} testID="done" style={[styles.done, { backgroundColor: colors.primary }, placed(done)]} />
        ))}
      </View>
      <AppText variant="small">{words}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.md },
  legend: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  key: { width: 24, height: 12, borderRadius: radius.control },
  line: { height: 24, borderRadius: radius.control, overflow: 'hidden' },
  planned: { position: 'absolute', top: 0, bottom: 0, borderWidth: 2, borderRadius: radius.control },
  done: { position: 'absolute', top: 4, bottom: 4, borderRadius: radius.control },
  ends: { flexDirection: 'row', justifyContent: 'space-between' },
  pages: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
});
