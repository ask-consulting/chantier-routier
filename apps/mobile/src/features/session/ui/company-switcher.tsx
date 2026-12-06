import type { IAccountChoice } from '@chantia/shared';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { usePendingWrites } from '@/shared/offline/outbox';
import { UnsentConfirm } from '@/shared/offline/unsent-confirm';
import { useColors } from '@/shared/theme/use-colors';
import { radius, space } from '@/shared/theme/tokens';
import { AppText, Card } from '@/shared/ui/kit';
import { fetchAccounts } from '../api';
import { useSession } from '../session-provider';

export const MY_ACCOUNTS_KEY = ['me', 'accounts'] as const;

/**
 * « Mes entreprises »: the companies the person works for, the current one
 * marked. Shown only when there is more than one — the same rule as the
 * web's switcher. Choosing another moves the session there, with nothing of
 * this one kept.
 */
export function CompanySwitcher() {
  const colors = useColors();
  const { switchAccount } = useSession();
  const accounts = useQuery({ queryKey: MY_ACCOUNTS_KEY, queryFn: fetchAccounts });
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const unsent = usePendingWrites();
  const [asking, setAsking] = useState<IAccountChoice | null>(null);

  const choices = accounts.data ?? [];
  if (choices.length < 2) {
    return null;
  }

  const choose = async (choice: IAccountChoice, confirmed = false) => {
    if (choice.current || pending) {
      return;
    }
    // What is not sent yet is lost with the company: said first.
    if (unsent > 0 && !confirmed) {
      setAsking(choice);
      return;
    }
    setAsking(null);
    setFailed(false);
    setPending(choice.accountId);
    try {
      await switchAccount(choice.accountId);
    } catch {
      setFailed(true);
      setPending(null);
    }
  };

  return (
    <Card style={{ padding: space.lg, gap: space.sm }}>
      <AppText variant="title">Mes entreprises</AppText>
      {choices.map((choice) => (
        <Pressable
          key={choice.accountId}
          accessibilityRole="button"
          accessibilityLabel={choice.current ? `${choice.organizationName}, entreprise actuelle` : `Passer à ${choice.organizationName}`}
          accessibilityState={{ selected: choice.current, busy: pending === choice.accountId }}
          disabled={choice.current || pending !== null}
          onPress={() => void choose(choice)}
          style={[styles.row, { borderColor: choice.current ? colors.primary : colors.border }]}
        >
          <AppText style={{ flex: 1 }}>{choice.organizationName}</AppText>
          {choice.current && <Check size={18} color={colors.primary} />}
          {pending === choice.accountId && <AppText variant="small">Passage…</AppText>}
        </Pressable>
      ))}
      {asking && unsent > 0 && (
        <UnsentConfirm
          count={unsent}
          action="changez d'entreprise"
          confirmLabel={`Passer à ${asking.organizationName}`}
          onCancel={() => setAsking(null)}
          onConfirm={() => void choose(asking, true)}
        />
      )}
      {failed && (
        <View accessibilityRole="alert">
          <AppText variant="small" style={{ color: colors.danger }}>
            Le changement d’entreprise a échoué. Réessayez.
          </AppText>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, paddingHorizontal: space.md, borderWidth: 1, borderRadius: radius.control },
});
