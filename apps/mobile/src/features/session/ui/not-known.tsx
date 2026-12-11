import { useAccessKnown } from '@/features/session/use-permission';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { AppText, Button, Screen } from '@/shared/ui/kit';

/** A list the screen waits for: its worksites, say. */
interface Awaited {
  data: unknown;
  isError: boolean;
  refetch(): unknown;
}

/**
 * Any screen that reads the rights — HSE, the machines on a worksite. Next to
 * `useAccessKnown`, not in `shared/`: `shared/` never reads a feature.
 *
 * Until the rights — and the list given — are read, the screen says it is
 * reading; unreadable, that it is, with a way to try again. Never « no
 * worksite » or « not allowed » meanwhile. `null`: all known, go on.
 */
export function useNotKnown(list?: Awaited) {
  const { t } = useI18n();
  const access = useAccessKnown();
  const failed = access.state === 'failed' || (list !== undefined && list.data === undefined && list.isError);
  if (access.state === 'known' && (list === undefined || list.data !== undefined)) {
    return null;
  }
  return (
    <Screen>
      <AppText variant="muted">{t(failed ? 'notKnown.failed' : 'notKnown.reading')}</AppText>
      {failed && (
        <Button
          onPress={() => {
            access.retry();
            void list?.refetch();
          }}
        >
          {t('notKnown.again')}
        </Button>
      )}
    </Screen>
  );
}
