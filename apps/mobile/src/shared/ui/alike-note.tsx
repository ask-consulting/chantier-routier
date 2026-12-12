import type { ITellsApart } from '@chantia/shared';
import { useI18n } from '@/shared/i18n/i18n-provider';
import { AppText } from './kit';

/** Under a list of workers: said when two have the same name and nothing here tells them apart. Nothing is blocked. */
export function AlikeNote({ of }: { of: readonly ITellsApart[] }) {
  const { t } = useI18n();
  return of.some((one) => one.alike) ? <AppText>{t('sameName.ask')}</AppText> : null;
}
