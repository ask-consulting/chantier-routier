import { useTranslations } from 'next-intl';
import { ButtonLink, Card, CardBody } from '@/shared/ui';

/** An address that leads to no page — or to one not open yet. The menu stays. */
export default function NotFound() {
  const t = useTranslations('pageError');
  return (
    <Card className="mx-auto max-w-xl">
      <CardBody className="flex flex-col items-start gap-4">
        <h1 className="text-lg font-semibold tracking-tight">{t('notFound')}</h1>
        <p className="text-sm text-fg-muted">{t('notFoundDescription')}</p>
        <ButtonLink href="/" variant="primary">
          {t('home')}
        </ButtonLink>
      </CardBody>
    </Card>
  );
}
