'use client';

import { useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CONTRACT_IMPORT_WARNINGS, type ContractImportColumn, type IContractImportOptions, type IContractImportPreview, type IContractImportProblem, type IContractImportSection, type IContractImportWarning, type IContractTotals } from '@chantia/shared';
import { Alert, Button, Checkbox, Dialog, Select, Table, TD, TH, THead, TRow } from '@/shared/ui';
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
 * A choice the file no longer has — a sheet, or a quantity column, it was
 * read with: `sheetUnknown`, `columnUnknown`. The screen goes back to the
 * API's proposal.
 */
export function importChoiceRefused(error: unknown): boolean {
  if (!(error instanceof ApiError)) {
    return false;
  }
  return (error.fields ?? []).some(
    (field) =>
      (field.field === 'sheet' && field.code === 'contractImport.errors.sheetUnknown') ||
      (field.field === 'quantityColumn' && field.code === 'contractImport.errors.columnUnknown'),
  );
}

/** A column's letters from its index: 0 is A, 25 is Z, 26 is AA. */
export function columnLetters(index: number): string {
  let letters = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  }
  return letters;
}

/** The choices of the preview, sent back as they are to import: the sheet and the quantity column read. */
const choiceOf = (plan: IContractImportPreview, keepZero: boolean): IContractImportOptions => ({
  sheet: plan.sheet,
  quantityColumn: plan.quantityColumn,
  // The same for the preview and the import: what is seen is what is written.
  ...(keepZero ? { includeZeroRows: true } : {}),
});

/** A name from the file or the worksite in a sentence: isolated, so an Arabic one never turns a French sentence round. */
const isolate = (text: string) => `\u2068${text}\u2069`;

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
  // Said once a choice the file no longer has was dropped for the API's proposal.
  const [choiceReset, setChoiceReset] = useState(false);
  // The lines at 0 kept (docs/28, B2): left out by default, as a tender's file lists what another lot buys.
  const [keepZero, setKeepZero] = useState(false);

  const say = (code: string) => (tAll.has(code) ? tAll(code) : t('importInvalid'));
  const column = (field: ContractImportColumn | null) => (field ? t(field) : '');

  /** The file read again with these choices; one it no longer has, read with the API's proposal. */
  const read = (chosen: File, options: IContractImportOptions) => {
    importing.reset();
    preview.mutate(
      { file: chosen, options },
      {
        onError: (error) => {
          if (importChoiceRefused(error) && (options.sheet !== undefined || options.quantityColumn !== undefined)) {
            setChoiceReset(true);
            read(chosen, keepZero ? { includeZeroRows: true } : {});
          }
        },
      },
    );
  };

  const choose = (chosen: File | null) => {
    setFile(chosen);
    setChoiceReset(false);
    importing.reset();
    preview.reset();
    if (chosen) {
      read(chosen, keepZero ? { includeZeroRows: true } : {});
    }
  };

  const plan = preview.data;
  const problems = importing.isError ? importProblemsOf(importing.error) : (plan?.problems ?? []);
  const failed = importing.isError ? importing.error : preview.isError ? preview.error : null;
  const fileProblem = importFileProblemOf(failed);
  const otherFailure = failed !== null && fileProblem === null && problems.length === 0 && !importChoiceRefused(failed);
  const priced = plan?.lines.some((line) => line.unitPrice !== undefined) ?? false;
  const ready = file !== null && plan !== undefined && plan.problems.length === 0 && plan.lines.length > 0 && !importing.isError;

  const confirm = () => {
    if (ready) {
      importing.mutate(
        { file, options: choiceOf(plan, keepZero) },
        {
          onSuccess: ({ created }) => onImported(created),
          // The file changed since the preview: read again with the proposal, nothing written.
          onError: (error) => {
            if (importChoiceRefused(error)) {
              setChoiceReset(true);
              read(file, keepZero ? { includeZeroRows: true } : {});
            }
          },
        },
      );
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

        {file && plan && (
          <ImportChoices plan={plan} disabled={preview.isPending || importing.isPending} onChoose={(options) => read(file, { ...options, ...(keepZero ? { includeZeroRows: true } : {}) })} />
        )}
        {file && plan && ((plan.zeroQuantityRows ?? 0) > 0 || keepZero) && (
          <Checkbox
            label={t('importKeepZero')}
            hint={keepZero ? t('importZeroKept') : t('importZeroSkipped', { count: plan.zeroQuantityRows ?? 0 })}
            checked={keepZero}
            disabled={preview.isPending || importing.isPending}
            onChange={(event) => {
              const keep = event.target.checked;
              setKeepZero(keep);
              // Read again with the same sheet and column: the lines and their count change.
              read(file, { sheet: plan.sheet, quantityColumn: plan.quantityColumn, ...(keep ? { includeZeroRows: true } : {}) });
            }}
          />
        )}
        {choiceReset && <Alert tone="info">{t('importChoiceReset')}</Alert>}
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
            <ImportSections sections={plan.sections ?? []} />
            <ImportTotals printed={plan.printedTotals} computed={plan.totals} />
            <ImportWarnings warnings={plan.warnings ?? []} truncated={plan.warningsTruncated ?? 0} />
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
                    <TD numeric>
                      {formatQuantity(line.contractQuantity, locale)}
                      {line.zeroQuantity && <span className="block text-xs text-muted">{t('importZeroLine')}</span>}
                    </TD>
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

/**
 * The chapters the file names (docs/28): a row with no unit nor quantity is
 * read as a heading, so the person sees which rows became one before
 * importing. Their names are the file's, shown as text only.
 */
function ImportSections({ sections }: { sections: readonly IContractImportSection[] }) {
  const t = useTranslations('contract');
  if (sections.length === 0) {
    return null;
  }
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{t('importSections', { count: sections.length })}</summary>
      <p className="mt-1 text-muted">{t('importSectionsHint')}</p>
      <ul className="mt-1 flex flex-col gap-1">
        {sections.map((section) => (
          <li key={section.key} dir="auto" className="break-words">
            {section.number ? `${section.number} · ${section.label}` : section.label}
            {section.row !== null && <span className="text-muted"> — {t('importSectionRow', { row: section.row })}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * What the person should look at before importing, nothing refused (docs/28,
 * B2): in the sheet's order, each on its row. A chapter's label given is the
 * worksite's, shown as text only, isolated in the sentence.
 */
function ImportWarnings({ warnings, truncated }: { warnings: readonly IContractImportWarning[]; truncated: number }) {
  const t = useTranslations('contract');
  const locale = useLocale() as Locale;
  if (warnings.length === 0) {
    return null;
  }
  const money = (value: unknown) => (typeof value === 'number' ? formatAmount(value, locale, 3) : '—');
  const say = (warning: IContractImportWarning) => {
    // Sent by the API after B2-3: its code compared as written, not yet in shared.
    if ((warning.code as string) === TOTAL_ROW_SKIPPED) {
      return t('importWarnings.totalRowSkipped');
    }
    switch (warning.code) {
      // Under budget:read only: the API sends none without it.
      case CONTRACT_IMPORT_WARNINGS.totalMismatch: {
        const values = { printed: money(warning.params?.printed), computed: money(warning.params?.computed) };
        if (warning.params?.source === 'sheet') {
          return t('importWarnings.totalMismatchSheet', values);
        }
        return t('importWarnings.totalMismatch', { ...values, total: totalLabel(t, warning.params?.total) });
      }
      case CONTRACT_IMPORT_WARNINGS.unknownUnit:
        return t('importWarnings.unknownUnit');
      case CONTRACT_IMPORT_WARNINGS.errorCellOutside:
        return t('importWarnings.errorCellOutside');
      case CONTRACT_IMPORT_WARNINGS.sectionLabelDiffers:
        return t('importWarnings.sectionLabelDiffers', { label: isolate(String(warning.params?.label ?? '')) });
      default:
        return t('importWarnings.other');
    }
  };
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{t('importWarnings.title', { count: warnings.length + truncated })}</summary>
      <ul className="mt-1 flex flex-col gap-1">
        {warnings.map((warning, index) => (
          <li key={`${warning.row}-${warning.code}-${index}`} className="break-words">
            {warning.row !== null && <span className="text-muted">{t('importSectionRow', { row: warning.row })} — </span>}
            {say(warning)}
          </li>
        ))}
      </ul>
      {truncated > 0 && <p className="mt-1 text-muted">{t('importWarnings.more', { count: truncated })}</p>}
    </details>
  );
}

/** A line starting « Total » that is no grand total nor a subtotal, skipped (docs/28, B2-3). */
const TOTAL_ROW_SKIPPED = 'contractImport.warnings.totalRowSkipped';

/** « Total HT », « TVA », « TTC »: which total a gap is on. */
function totalLabel(t: ReturnType<typeof useTranslations<'contract'>>, total: unknown): string {
  return total === 'vat' ? t('importTotals.vat') : total === 'inclTax' ? t('importTotals.inclTax') : t('importTotals.exclTax');
}

/**
 * The totals printed at the bottom of the sheet beside those worked out from
 * its lines (docs/28): under `budget:read` only — the API sends neither
 * without it, and nothing is shown then.
 */
function ImportTotals({ printed, computed }: { printed: IContractTotals | null | undefined; computed: IContractTotals | null | undefined }) {
  const t = useTranslations('contract');
  const locale = useLocale() as Locale;
  if (!printed && !computed) {
    return null;
  }
  const money = (value: number | null | undefined) => (value === null || value === undefined ? '—' : formatAmount(value, locale, 3));
  return (
    <Table>
      <THead>
        <tr>
          <TH>{t('importTotals.title')}</TH>
          <TH numeric>{t('importTotals.printed')}</TH>
          <TH numeric>{t('importTotals.computed')}</TH>
        </tr>
      </THead>
      <tbody>
        {(['exclTax', 'vat', 'inclTax'] as const).map((kind) => (
          <TRow key={kind}>
            <TD>{totalLabel(t, kind)}</TD>
            <TD numeric>{money(printed?.[kind])}</TD>
            <TD numeric>{money(computed?.[kind])}</TD>
          </TRow>
        ))}
      </tbody>
    </Table>
  );
}

/**
 * The sheet and the quantity column the file is read with, when it has more
 * than one. Their names are the file's, shown as text only, cut by the
 * field's width.
 */
function ImportChoices({ plan, disabled, onChoose }: { plan: IContractImportPreview; disabled: boolean; onChoose: (options: IContractImportOptions) => void }) {
  const t = useTranslations('contract');
  const sheets = plan.sheets ?? [];
  const columns = plan.quantityColumns ?? [];
  if (sheets.length < 2 && columns.length < 2) {
    return null;
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {sheets.length > 1 && plan.sheet !== undefined && (
        <div className="min-w-0">
          <Select
            label={t('importSheet')}
            className="w-full truncate"
            value={String(plan.sheet)}
            disabled={disabled}
            options={sheets.map((sheet) => ({
              value: String(sheet.index),
              label: sheet.itemRows === null ? sheet.name : t('importSheetRows', { name: sheet.name, count: sheet.itemRows }),
            }))}
            // Another sheet, its own columns: the API proposes one again.
            onChange={(event) => onChoose({ sheet: Number(event.target.value) })}
          />
        </div>
      )}
      {columns.length > 1 && plan.quantityColumn !== undefined && (
        <div className="min-w-0">
          <Select
            label={t('importQuantityColumn')}
            className="w-full truncate"
            value={String(plan.quantityColumn)}
            disabled={disabled}
            options={columns.map((column) => ({
              value: String(column.index),
              label: column.header
                ? t('importColumnNamed', { header: column.header, letter: columnLetters(column.index) })
                : t('importColumnLetter', { letter: columnLetters(column.index) }),
            }))}
            onChange={(event) => onChoose({ sheet: plan.sheet, quantityColumn: Number(event.target.value) })}
          />
        </div>
      )}
    </div>
  );
}
