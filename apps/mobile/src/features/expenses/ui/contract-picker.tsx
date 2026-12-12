import { Permission } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAccessSettled, usePermission } from '@/features/session/use-permission';
import { formatShortDay } from '@/features/journal/model/day';
import { NetworkError } from '@/shared/api/http-client';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { useForgetWhenDenied } from '@/shared/lib/use-forget-when-denied';
import { space } from '@/shared/theme/tokens';
import { AppText, Button, Chip } from '@/shared/ui/kit';
import { expenseKeys, fetchContracts } from '../api';
import { contractChoices, goneWords, type Contract, type Contracts } from '../model/contract';

const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * The contracts a « Sous-traitance » expense may pay, under `purchase:read`.
 * Read online and held in memory only, a minute at most once the screen is
 * gone: **never written to the phone**. `worksiteId` null: not asked.
 */
export function useContracts(accountId: string, worksiteId: string | null): { contracts: Contracts; again: () => void } {
  const allowed = usePermission(Permission.PURCHASE_READ, worksiteId ?? '');
  const settled = useAccessSettled();
  const key = expenseKeys.contracts(accountId, worksiteId ?? '');
  useForgetWhenDenied(key, allowed);
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchContracts(worksiteId!, signal),
    enabled: Boolean(accountId) && worksiteId !== null && allowed && settled,
    networkMode: 'always',
    // Off by default with the mode above: the list comes back with the network.
    refetchOnReconnect: true,
    gcTime: 60_000,
  });
  const contracts = (): Contracts => {
    if (!allowed || read.data === null) return { kind: 'denied' };
    if (read.data) return read.data.length === 0 ? { kind: 'none' } : { kind: 'list', ...contractChoices(read.data) };
    return read.isError ? { kind: 'unread', offline: read.error instanceof NetworkError } : { kind: 'reading' };
  };
  return { contracts: contracts(), again: () => void read.refetch() };
}

/** Nothing is chosen ahead: a contract, or « outside », each saying what it does to the worksite's cost. */
export function ContractPicker({
  contracts,
  again,
  answer,
  gone,
  onChoose,
}: {
  contracts: Contracts;
  again(): void;
  answer: string | null | undefined;
  /** The one chosen is no longer there: said at once, and « outside » is then a gesture of its own, list or not. */
  gone: boolean;
  onChoose(id: string | null): void;
}) {
  const { t, locale } = useI18n();
  const name = ({ label, supplierName }: Contract) => `${isolate(label)} · ${isolate(supplierName)}`;
  const stated = (one: Contract) => (one.stated ? t('expense.contractStated', { percent: one.stated.percent, date: formatShortDay(one.stated.on, locale) }) : t('expense.contractNotStated'));
  const outside = <Chip on={answer === null} label={t('expense.outside')} onPress={() => onChoose(null)} />;
  return (
    <>
      <AppText variant="muted">{t('expense.contract')}</AppText>
      {contracts.kind === 'reading' && <AppText variant="muted">{t('expense.contractsLoading')}</AppText>}
      {gone && <AppText>{t(goneWords(contracts))}</AppText>}
      {/* « It will go outside » is not true of one held on a contract: not said then. */}
      {contracts.kind === 'denied' && !gone && <AppText>{t('expense.contractsDenied')}</AppText>}
      {contracts.kind === 'none' && !gone && <AppText>{t('expense.noContractYet')}</AppText>}
      {(contracts.kind === 'denied' || contracts.kind === 'none') && gone && <Button onPress={() => onChoose(null)}>{t('expense.chooseOutside')}</Button>}
      {contracts.kind === 'unread' && (
        <View style={{ gap: space.sm }}>
          <AppText>{t(contracts.offline ? 'expense.contractsOffline' : 'expense.contractsError')}</AppText>
          <AppText>{t('expense.contractsWait')}</AppText>
          <Button onPress={again}>{t('expense.teamAgain')}</Button>
          <View style={styles.wrap}>{outside}</View>
        </View>
      )}
      {contracts.kind === 'list' && (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel={t('expense.contract')} style={styles.wrap}>
            {contracts.offered.map((one) => (
              <Chip key={one.id} on={answer === one.id} label={one.twin ? `${name(one)} · ${stated(one)}` : name(one)} onPress={() => onChoose(one.id)} />
            ))}
            {outside}
          </View>
          {contracts.alike.map((one) => (
            <AppText key={one.id}>{t('expense.contractsAlike', { contract: name(one) })}</AppText>
          ))}
          {answer !== undefined && <AppText variant="small">{t(answer === null ? 'expense.outsideHint' : 'expense.contractHint')}</AppText>}
        </>
      )}
    </>
  );
}

/** One refused for its contract: sent outside any only after its effect on the cost is said again. Gone with the refusal. */
export function SendOutside({ onSend }: { onSend(): void }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <Button onPress={() => setAsking(true)}>{t('expense.sendOutside')}</Button>;
  }
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: space.sm, flexShrink: 1 }}>
      <AppText>{t('expense.outsideHint')}</AppText>
      <View style={styles.wrap}>
        {/* First, so a double press on the question does not land on the sending. */}
        <Button onPress={() => setAsking(false)}>{t('expense.notNow')}</Button>
        <Button onPress={onSend}>{t('expense.sendOutside')}</Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } });
