import { ApiError, contractualEndDateOf, Permission } from '@chantia/shared';
import { StyleSheet, View } from 'react-native';
import { formatDay, keptSaid } from '@/features/journal/model/day';
import { useSession } from '@/features/session/session-provider';
import { useAccessKnown, usePermission } from '@/features/session/use-permission';
import { useWorksite } from '@/features/worksites/queries';
import { NetworkError } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import { formatAmount } from '@/shared/lib/format';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Card, Notice, Screen } from '@/shared/ui/kit';
import { sheetNumber, type MarketFacts } from '../model/facts';
import { contractKeys, useMarketAmounts, useMarketFacts } from '../queries';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { LinearView } from './linear-view';

/**
 * The market sheet, read only (docs/28): its facts as the web's sheet says
 * them, the last day worked out by shared. Only with `contract:read` on the
 * worksite — nothing asked otherwise. Offline, the facts kept, with the day
 * they were read.
 */
export function ContractScreen({ worksiteId }: { worksiteId: string }) {
  const { user } = useSession();
  // Read under an account only: nothing kept under none.
  return user ? <ContractOf accountId={user.id} worksiteId={worksiteId} /> : null;
}

function ContractOf({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const { t, locale } = useI18n();
  const access = useAccessKnown();
  const reads = usePermission(Permission.CONTRACT_READ, worksiteId);
  const facts = useMarketFacts(accountId, worksiteId, reads);
  // contract:read taken away while open: the sheet, its amounts and the road leave the memory at once — as the web (#706).
  useForgetWhenDenied(contractKeys.all, reads);
  const client = useWorksite(accountId, worksiteId).data?.value.client ?? null;

  if (access.state !== 'known') {
    return (
      <Screen>
        <AppText variant="muted">{t(access.state === 'reading' ? 'contract.loading' : 'contract.failed')}</AppText>
        {access.state === 'failed' ? <Button onPress={access.retry}>{t('worksites.retry')}</Button> : null}
      </Screen>
    );
  }
  if (!reads) {
    return (
      <Screen>
        <AppText variant="muted">{t('contract.notAllowed')}</AppText>
      </Screen>
    );
  }
  if (!facts.data) {
    const key = !facts.isError
      ? 'contract.loading'
      : facts.error instanceof NetworkError
        ? 'contract.offline'
        : facts.error instanceof ApiError && facts.error.status === 404
          ? 'contract.notFound'
          : 'contract.failed';
    return (
      <Screen>
        <AppText variant="muted">{t(key)}</AppText>
        {facts.isError && key !== 'contract.notFound' ? <Button onPress={() => void facts.refetch()}>{t('worksites.retry')}</Button> : null}
      </Screen>
    );
  }
  const { value, keptAt } = facts.data;
  return (
    <Screen>
      <AppText variant="title">{t('contract.title')}</AppText>
      {keptAt !== null && <Notice>{keptSaid(t, 'contract', keptAt, locale)}</Notice>}
      {value === null ? <AppText variant="muted">{t('contract.none')}</AppText> : <Facts facts={value} client={client} />}
      {value === null ? null : <Amounts accountId={accountId} worksiteId={worksiteId} />}
      {/* The road comes from the schedule, not the sheet: shown with or without one. */}
      <LinearView accountId={accountId} worksiteId={worksiteId} />
    </Screen>
  );
}

function Facts({ facts, client }: { facts: MarketFacts; client: string | null }) {
  const { t, locale } = useI18n();
  const none = t('contract.notGiven');
  const percent = (permille: number | null) => (permille === null ? none : t('contract.percent', { value: sheetNumber(permille / 10, locale) }));
  const end = contractualEndDateOf(facts.orderToStartDate, facts.durationDays);
  const rows: [string, string][] = [
    ['client', client ?? none],
    ['label', facts.label],
    ['tenderNumber', facts.tenderNumber ?? none],
    ['lot', facts.lot ?? none],
    ['durationDays', facts.durationDays === null ? none : t('contract.days', { count: facts.durationDays })],
    ['orderToStartDate', facts.orderToStartDate === null ? t('contract.noOrder') : formatDay(facts.orderToStartDate, locale)],
    ['contractualEndDate', end === null ? none : formatDay(end, locale)],
    ['vat', percent(facts.vatPermille)],
    ['retention', percent(facts.retentionPermille)],
    ['performanceBond', percent(facts.performanceBondPermille)],
    ['penaltyPerDay', facts.penaltyPerDayDivisor === null ? none : t('contract.perDay', { divisor: sheetNumber(facts.penaltyPerDayDivisor, locale) })],
    ['penaltyCap', percent(facts.penaltyCapPermille)],
    ['warrantyMonths', facts.warrantyMonths === null ? none : t('contract.months', { count: facts.warrantyMonths })],
    ['priceRevision', facts.priceRevision === null ? none : t(facts.priceRevision ? 'contract.revisable' : 'contract.firm')],
  ];
  return (
    <Card style={styles.card}>
      {rows.map(([field, said]) => (
        <View key={field} accessible style={{ gap: 2 }}>
          <AppText variant="small">{t(`contract.fields.${field}`)}</AppText>
          <AppText>{said}</AppText>
        </View>
      ))}
    </Card>
  );
}

/**
 * The market's amounts (docs/28), under `budget:read` on the worksite: without
 * it the card is not there at all — never asked for. Read online only, never
 * kept on the phone: offline, it says so.
 */
function Amounts({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const seesBudget = usePermission(Permission.BUDGET_READ, worksiteId);
  // budget:read taken away while open: the amounts leave the memory at once, the card with them.
  useForgetWhenDenied(contractKeys.amounts(accountId, worksiteId), seesBudget);
  return seesBudget ? <AmountsCard accountId={accountId} worksiteId={worksiteId} /> : null;
}

function AmountsCard({ accountId, worksiteId }: { accountId: string; worksiteId: string }) {
  const { t, locale } = useI18n();
  const online = useOnline();
  const amounts = useMarketAmounts(accountId, worksiteId, online);
  if (amounts.data === null) {
    return null;
  }
  const said = !online
    ? t('contract.amounts.online')
    : amounts.isError
      ? t('contract.amounts.failed')
      : !amounts.data
        ? t('contract.amounts.loading')
        : null;
  const money = (value: number | null) => (value === null ? t('contract.amounts.notWorkedOut') : formatAmount(value, locale));
  return (
    <Card style={styles.card}>
      <AppText variant="title">{t('contract.amounts.title')}</AppText>
      {said !== null ? (
        <>
          <AppText variant="muted">{said}</AppText>
          {online && amounts.isError ? <Button onPress={() => void amounts.refetch()}>{t('worksites.retry')}</Button> : null}
        </>
      ) : (
        (
          [
            ['exclTax', amounts.data!.amountExclTax],
            ['vat', amounts.data!.vat],
            ['inclTax', amounts.data!.amountInclTax],
            ['performanceBond', amounts.data!.performanceBond],
            ['retention', amounts.data!.retention],
            ['penaltyPerDay', amounts.data!.penaltyPerDay],
            ['penaltyCap', amounts.data!.penaltyCap],
          ] as const
        ).map(([field, value]) => (
          <View key={field} accessible style={{ gap: 2 }}>
            <AppText variant="small">{t(`contract.amounts.${field}`)}</AppText>
            <AppText>{money(value)}</AppText>
          </View>
        ))
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.lg, gap: space.md },
});
