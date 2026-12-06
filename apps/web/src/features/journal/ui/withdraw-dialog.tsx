'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { JOURNAL_REASON_MAX, saysSomething, type IJournalEntry } from '@chantia/shared';
import { Alert, Button, Dialog } from '@/shared/ui';
import { withdrawJournalEntry } from '../api/journal-entry.api';
import { journalKeys } from '../api/journal.queries';
import { withdrawError } from '../model/note-entry';

/**
 * Withdrawing a note, with its reason — before the day is closed. It stays on
 * the page, struck through; after the closing, one corrects it by a new note.
 * The page is read again whatever the answer: a refusal means it changed.
 *
 * A withdrawal has no key: sent again after an answer lost, it meets
 * `alreadyWithdrawn` — what was asked is done, so it is a success, as it is
 * when someone else withdrew it meanwhile; the page read again says by whom.
 */
export function WithdrawDialog({ worksiteId, entry, onClose }: { worksiteId: string; entry: IJournalEntry; onClose: () => void }) {
  const t = useTranslations('journalNote');
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const withdraw = useMutation({
    mutationFn: async () => {
      try {
        await withdrawJournalEntry(entry.id, { reason: reason.trim() });
      } catch (error) {
        if (withdrawError(error) !== 'alreadyWithdrawn') {
          throw error;
        }
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: journalKeys.ofWorksite(worksiteId) }),
    onSuccess: onClose,
  });

  return (
    <Dialog
      open
      size="md"
      title={t('withdrawTitle')}
      closeLabel={t('keep')}
      onClose={onClose}
      busy={withdraw.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={withdraw.isPending}>
            {t('keep')}
          </Button>
          <Button variant="primary" loading={withdraw.isPending} disabled={!saysSomething(reason)} onClick={() => withdraw.mutate()}>
            {t('confirmWithdraw')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('withdrawDescription')}</p>
        {withdraw.isError && <Alert tone="danger">{t(`withdrawErrors.${withdrawError(withdraw.error)}`)}</Alert>}
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t('reason')}
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={JOURNAL_REASON_MAX}
            required
            className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
          />
        </label>
      </div>
    </Dialog>
  );
}
