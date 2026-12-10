'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Button } from '@/shared/ui';
import { fetchDaoExport } from '../api/dao-imports.api';
import { DAO_EXPORTS, exportFailure, exportFileName, type DaoExport, type ExportFailure } from '../model/exports';

/**
 * The browser saves a blob under a name: through a link made and clicked. The
 * address is let go one tick later — some browsers start the download only
 * after the click returns, and would find it gone.
 */
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/**
 * What a read draft exports (docs/29): the schedule as CSV, the sheet as
 * `resume.json` — what was read, never an original file. Asked with the
 * session's token, saved under a name made here. Prices come only as the API
 * sends them (`budget:read`).
 */
export function DaoExports({ draftId }: { draftId: string }) {
  const t = useTranslations('daoImports.exports');
  const [pending, setPending] = useState<DaoExport | null>(null);
  const [failure, setFailure] = useState<ExportFailure | null>(null);

  const download = async (which: DaoExport) => {
    setPending(which);
    setFailure(null);
    try {
      save(await fetchDaoExport(draftId, which), exportFileName(draftId, which));
    } catch (error) {
      setFailure(exportFailure(error));
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{t('title')}</h2>
      <p className="text-xs text-fg-muted">{t('what')}</p>
      <div className="flex flex-wrap gap-2">
        {DAO_EXPORTS.map((which) => (
          <Button
            key={which}
            size="sm"
            variant="secondary"
            // A double click saves twice, and must not select the label besides.
            className="select-none"
            loading={pending === which}
            disabled={pending !== null && pending !== which}
            onClick={() => void download(which)}
          >
            {t(which === 'bordereau.csv' ? 'csv' : 'resume')}
          </Button>
        ))}
      </div>
      {failure && <Alert tone="danger">{t(`errors.${failure}`)}</Alert>}
    </div>
  );
}
