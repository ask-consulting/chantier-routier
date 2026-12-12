'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { SUBCONTRACT_ERRORS, type ISubcontract } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { savedNothing } from '@/shared/lib/request-id';
import { Alert, Button, ConfirmDialog, useToast } from '@/shared/ui';
import { useDeleteSubcontract } from '../api/subcontract.queries';
import { isolate } from '../model/subcontract-form';

const SAID: readonly string[] = [SUBCONTRACT_ERRORS.subcontractInUse, SUBCONTRACT_ERRORS.worksiteCompleted];

/** Why it is still there, as a message key; with no answer, it may be gone — asked again, nothing is deleted twice. */
function whyNot(error: unknown): string {
  if (!savedNothing(error)) {
    return 'deleteNoAnswer';
  }
  const code = error instanceof ApiError ? error.fields?.find((one) => SAID.includes(one.code))?.code : undefined;
  return code === undefined ? 'deleteFailed' : code === SUBCONTRACT_ERRORS.subcontractInUse ? 'errors.subcontractInUse' : 'errors.worksiteCompleted';
}

/** Deleting a contract typed by mistake, after a question: only while nothing is on it. */
export function DeleteContract({ subcontract, worksiteId }: { subcontract: ISubcontract; worksiteId: string }) {
  const t = useTranslations('subcontracts');
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  const remove = useDeleteSubcontract(subcontract.id, worksiteId, (listed) =>
    toast(t(listed === 'out' ? 'deleteMissing' : 'deleteMissingUnread', { label: isolate(subcontract.label) }), 'warning'),
  );
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          // A refusal of an earlier try is not this one's.
          remove.reset();
          setAsking(true);
        }}
      >
        {t('delete')}
      </Button>
      <ConfirmDialog
        open={asking}
        tone="danger"
        title={t('deleteTitle', { label: isolate(subcontract.label) })}
        description={
          <>
            {t('deleteDescription', { supplier: isolate(subcontract.supplierName) })}
            {remove.isError && <Alert tone="danger">{t(whyNot(remove.error))}</Alert>}
          </>
        }
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        pending={remove.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => remove.mutate(undefined, { onSuccess: () => setAsking(false) })}
      />
    </>
  );
}
