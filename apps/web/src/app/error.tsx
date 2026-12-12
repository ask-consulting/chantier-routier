'use client';

import { useTranslations } from 'next-intl';
import { Button, Card, CardBody } from '@/shared/ui';

/**
 * A page that could not be drawn. The menu around it stays: only the page gives
 * way to this.
 *
 * Both ways out load the page whole. What broke may be code replaced since by a
 * new version, or something kept in memory: going on without a reload would
 * meet it again. Nothing of the error is shown, nor sent anywhere.
 */
export default function PageError() {
  const t = useTranslations('pageError');
  return (
    <Card className="mx-auto max-w-xl">
      <CardBody className="flex flex-col items-start gap-4" role="alert">
        <h1 className="text-lg font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-fg-muted">{t('description')}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => window.location.reload()}>
            {t('reload')}
          </Button>
          <Button onClick={() => window.location.assign('/')}>{t('home')}</Button>
        </div>
      </CardBody>
    </Card>
  );
}
