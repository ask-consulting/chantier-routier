import { useI18n } from '@/shared/i18n/i18n-provider';
import { AppText, Button } from '@/shared/ui/kit';
import type { useAccessKnown } from './use-permission';

/**
 * What a screen says while the account's rights are not known: loading, or
 * not read with a way to try again — never « not allowed », which a person
 * who has the right would otherwise see for a moment.
 */
export function RightsPending({ access, loading, failed }: { access: ReturnType<typeof useAccessKnown>; loading: string; failed: string }) {
  const { t } = useI18n();
  return (
    <>
      <AppText variant="muted">{t(access.state === 'failed' ? failed : loading)}</AppText>
      {access.state === 'failed' ? <Button onPress={access.retry}>{t('worksites.retry')}</Button> : null}
    </>
  );
}
