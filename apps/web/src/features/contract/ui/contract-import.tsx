'use client';

import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { ContractImportColumn, IContractImportProblem } from '@chantia/shared';
import { Alert, Button, Dialog, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { ApiError } from '@/shared/api/http-client';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useImportContractItems, usePreviewContractImport } from '../api/contract.queries';
import { formatQuantity } from '../model/contract-display';

/** Lines shown in the preview: the rest are counted. */
const SHOWN_LINES = 50;

/** The lines an import refused, as the API names them: `<row>.<column>`. */
export function importProblemsOf(error: unknown): IContractImportProblem[] {
  if (!(error instanceof ApiError)) {
    return [];
  }
  return (error.fields ?? []).flatMap((field) => {
    const match = /^(\d+)\.(\w+)$/.exec(field.field);
    return match ? [{ row: Number(match[1]), field: match[2] as ContractImportColumn, code: field.code }] : [];
  });
}

/** Why a file was refused as a whole — or the server busy: a translation key, or null. */
export function importFileProblemOf(error: unknown): string | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  const code = error.fields?.find((field) => field.field === 'file')?.code;
  return code ?? null;
}

/**
 * The schedule from a spreadsheet: a file chosen, what it would add looked
 * at — every problem on its row — then added, all of it or none.
 */
export function ContractImportDialog({
  worksiteId,
  onClose,
  onImported,
}: {
  worksiteId: string;
  onClose: () => void;
  onImported: (created: number) => void;
}) {
  const t = useTranslations('contract');
  const tAll = useTranslations();
  const locale = useLocale() as Locale;
  const input = useRef<HTMLInputElement>(null);
  const preview = usePreviewContractImport(worksiteId);
  const importing = useImportContractItems(worksiteId);
  const [file, setFile] = useState<File | null>(null);

  const say = (code: string) => (tAll.has(code) ? tAll(code) : t('importInvalid'));
  const column = (field: ContractImportColumn | null) => (field ? t(field) : '');

  const choose = (chosen: File | null) => {
    setFile(chosen);
    importing.reset();
    preview.reset();
    if (chosen) {
      preview.mutate(chosen);
    }
  };

  const plan = preview.data;
  const problems = importing.isError ? importProblemsOf(importing.error) : (plan?.problems ?? []);
  const failed = importing.isError ? importing.error : preview.isError ? preview.error : null;
  const fileProblem = importFileProblemOf(failed);
  const otherFailure = failed !== null && fileProblem === null && problems.length === 0;
  const priced = plan?.lines.some((line) => line.unitPrice !== undefined) ?? false;
  const ready = file !== null && plan !== undefined && plan.problems.length === 0 && plan.lines.length > 0 && !importing.isError;

  const confirm = () => {
    if (ready) {
      importing.mutate(file, { onSuccess: ({ created }) => onImported(created) });
    }
  };

  return (
    <Dialog
      open
      size="md"
      title={t('importTitle')}
      closeLabel={t('cancel')}
      onClose={onClose}
      busy={preview.isPending || importing.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={importing.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={importing.isPending} disabled={!ready} onClick={confirm}>
            {t('importConfirm', { count: ready ? plan.lines.length : 0 })}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{t('importHint')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={() => input.current?.click()} loading={preview.isPending}>
            {file ? t('importChooseAnother') : t('importChoose')}
          </Button>
          {file && (
            <span className="truncate text-sm" dir="ltr">
              {file.name}
            </span>
          )}
          <input
            ref={input}
            type="file"
            className="sr-only"
            aria-label={t('importChoose')}
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              choose(event.target.files?.[0] ?? null);
              // The same file chosen again, once corrected, is read again.
              event.target.value = '';
            }}
          />
        </div>

        {fileProblem && <Alert tone="danger">{say(fileProblem)}</Alert>}
        {otherFailure && <Alert tone="danger">{t('importError')}</Alert>}
        {plan?.pricesIgnored && <Alert tone="info">{t('importPricesIgnored')}</Alert>}
        {plan && plan.cleanedCells > 0 && <Alert tone="info">{t('importCleaned', { count: plan.cleanedCells })}</Alert>}

        {problems.length > 0 && (
          <>
            <Alert tone="danger">{t('importProblems', { count: problems.length })}</Alert>
            <Table>
              <THead>
                <tr>
                  <TH numeric>{t('importRow')}</TH>
                  <TH>{t('importColumn')}</TH>
                  <TH>{t('importProblem')}</TH>
                </tr>
              </THead>
              <tbody>
                {problems.map((problem, index) => (
                  <TRow key={`${problem.row}-${problem.field}-${index}`}>
                    <TD numeric>{problem.row}</TD>
                    <TD>{column(problem.field)}</TD>
                    <TD>{say(problem.code)}</TD>
                  </TRow>
                ))}
              </tbody>
            </Table>
          </>
        )}

        {plan && plan.problems.length === 0 && plan.lines.length > 0 && (
          <>
            <p className="text-sm font-medium">{t('importLines', { count: plan.lines.length })}</p>
            <Table>
              <THead>
                <tr>
                  <TH>{t('number')}</TH>
                  <TH>{t('label')}</TH>
                  <TH>{t('unit')}</TH>
                  <TH numeric>{t('contractQuantity')}</TH>
                  {priced && <TH numeric>{t('unitPrice')}</TH>}
                </tr>
              </THead>
              <tbody>
                {plan.lines.slice(0, SHOWN_LINES).map((line) => (
                  <TRow key={line.row}>
                    <TD className="tabular-nums" dir="ltr">
                      {line.number}
                    </TD>
                    <TD>{line.label}</TD>
                    <TD>{line.unit}</TD>
                    <TD numeric>{formatQuantity(line.contractQuantity, locale)}</TD>
                    {priced && <TD numeric>{formatAmount(line.unitPrice, locale, 3)}</TD>}
                  </TRow>
                ))}
              </tbody>
            </Table>
            {plan.lines.length > SHOWN_LINES && (
              <p className="text-sm text-muted">{t('importMore', { count: plan.lines.length - SHOWN_LINES })}</p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
