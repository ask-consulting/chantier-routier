'use client';

import { useRef } from 'react';
import { useTranslations } from 'next-intl';
import type { ListPages } from '@/shared/api/list-pages';
import { Alert } from './alert';
import { Button } from './button';

/**
 * The foot of a list read page after page: « 20 sur 43 », and « Voir plus ».
 * Nothing when the first page holds everything.
 */
export function SeeMore({ list }: { list: ListPages<unknown> }) {
  const t = useTranslations('common');
  const count = useRef<HTMLParagraphElement>(null);
  const shown = list.items?.length ?? 0;
  if (shown === 0 || (!list.hasMore && shown <= FIRST_PAGE && shown >= list.total)) {
    return null;
  }
  return (
    <div className="flex flex-col items-center gap-2">
      {list.moreFailed && !list.loadingMore && <Alert tone="danger">{t('moreFailed')}</Alert>}
      {/* Takes the focus the button leaves, so a keyboard stays in the list. */}
      <p ref={count} tabIndex={-1} role="status" className="text-sm text-fg-muted">
        {t('shownOf', { shown, total: list.total })}
      </p>
      {list.hasMore && (
        <Button
          loading={list.loadingMore}
          disabled={list.isPlaceholderData}
          onClick={() => {
            count.current?.focus({ preventScroll: true });
            list.loadMore();
          }}
        >
          {t('seeMore')}
        </Button>
      )}
    </div>
  );
}

/** The API's own page size (`DEFAULT_PAGE_SIZE`): under it, there was never a second page. */
const FIRST_PAGE = 20;
