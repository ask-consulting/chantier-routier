'use client';

import { useTranslations } from 'next-intl';
import { leftUnknown } from '@/shared/api/create-again';
import { Alert } from './alert';
import { Button } from './button';

interface CreationNoticeProps {
  /** The creation's failure: says nothing of a plain refusal (`leftUnknown`). */
  error: unknown;
  /** « Un ouvrier porte ce nom : … » */
  found: string;
  /** To the one found: its sheet, or itself where one is picked. */
  onOpen: () => void;
  openLabel?: string;
  onAnother: () => void;
  anotherLabel?: string;
  /** What is in the boxes cannot go, or is on its way. */
  disabled: boolean;
}

/**
 * A creation left without an answer, and what comes after: the list read
 * again holds one like it — open it, or say that this one is another —, or
 * could not be read.
 */
export function CreationNotice({ error, found, onOpen, openLabel, onAnother, anotherLabel, disabled }: CreationNoticeProps) {
  const t = useTranslations('common');
  const unknown = leftUnknown(error);
  if (unknown === null) {
    return null;
  }
  if (unknown !== 'foundAgain') {
    return <Alert tone="signal">{t(unknown)}</Alert>;
  }
  return (
    <Alert tone="signal" className="flex flex-col gap-3">
      <p>{found}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={onOpen}>
          {openLabel ?? t('openFile')}
        </Button>
        <Button size="sm" variant="secondary" onClick={onAnother} disabled={disabled}>
          {anotherLabel ?? t('addAnother')}
        </Button>
      </div>
    </Alert>
  );
}
