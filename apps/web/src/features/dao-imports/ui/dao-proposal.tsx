'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ApiError, daoSourceUnit, duplicateItemNumbers, contractTotals, type IDaoImport, type IDaoProposal, type IDaoProposedItem, type IDaoSource, daoProposalWarnings, DAO_PROPOSAL_WARNINGS, Permission, type DaoImportFileKind } from '@chantia/shared';
import { usePermissionEverywhere } from '@/features/auth';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { Alert, Button, Card, CardBody, CardHeader, CardTitle, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { usePutDaoProposal } from '../api/dao-imports.queries';
import { changedFields, checkItem, checkSectionLabel, edited, hasEdits, NO_EDITS, putOf, typedOf, type ItemEdit, type ItemProblem, type ProposalEdits, type TypedItem } from '../model/proposal-edit';
import { DAO_PROPOSAL_EDIT_READY } from '../model/ready';
import { DaoValidate, DaoWorksiteMade, type ClientPicker } from './dao-validate';

/**
 * Screen 2 of docs/28 and docs/29: what a `ready` draft proposes, to check
 * before anything is made — the market sheet's facts, the schedule by
 * chapter, the totals (amounts only as the API sends them: under
 * `budget:read`, none otherwise) and what to look at twice. Each value says
 * where it was read. Whoever may make a worksite corrects a line or a
 * chapter where it stands (behind DAO_PROPOSAL_EDIT_READY): each correction is
 * shown at once — alerts and totals with it — marked « modifiée », and saved
 * as one whole proposal, or given up whole.
 */
export function DaoProposalReview({ draft, proposal, ClientPicker }: { draft: IDaoImport; proposal: IDaoProposal; ClientPicker: ClientPicker }) {
  const fileNames: FileNames = new Map(draft.files.map((file) => [file.id, { name: file.originalName, kind: file.kind }]));
  // The rule the API applies, from the grant: `budget:read` on every worksite. The API leaves the amounts out otherwise.
  const withPrices = usePermissionEverywhere(Permission.BUDGET_READ);
  // The right to send a tender is the right to correct it: a worksite and its contract, everywhere.
  const contract = usePermissionEverywhere(Permission.CONTRACT_MANAGE);
  const worksite = usePermissionEverywhere(Permission.WORKSITE_MANAGE);
  // The version read goes with every write, 1 at least as the API asks: without it, nothing is offered to write — never a 0 sent.
  const version = draft.version !== undefined && draft.version >= 1 ? draft.version : null;
  const editable = DAO_PROPOSAL_EDIT_READY && contract && worksite && draft.worksiteId === null && version !== null;
  const [edits, setEdits] = useState<ProposalEdits>(NO_EDITS);
  const [open, setOpen] = useState<OpenRow>(null);
  const shown = edited(proposal, edits);
  const save = usePutDaoProposal(draft.id);
  const refused = refusedPaths(save.error);
  const onItem = (index: number, edit: ItemEdit | null) =>
    setEdits((before) => {
      const items = { ...before.items };
      if (edit === null || changedFields(proposal.items[index]!, edit).length === 0) {
        delete items[index];
      } else {
        items[index] = edit;
      }
      return { ...before, items };
    });
  const onSection = (index: number, label: string | null) =>
    setEdits((before) => {
      const sections = { ...before.sections };
      if (label === null || label === proposal.sections[index]!.label) {
        delete sections[index];
      } else {
        sections[index] = label;
      }
      return { ...before, sections };
    });
  return (
    <div className="flex flex-col gap-section">
      <ReviewAlerts proposal={shown} withPrices={withPrices} />
      <Facts proposal={shown} fileNames={fileNames} withPrices={withPrices} />
      <Items
        proposal={shown}
        read={proposal}
        fileNames={fileNames}
        withPrices={withPrices}
        edit={editable ? { edits, open, setOpen, onItem, onSection, refused } : null}
      />
      {withPrices && <Totals proposal={shown} />}
      {editable && version !== null && (hasEdits(edits) || save.isError) && (
        <SaveBar
          pending={save.isPending}
          error={save.error}
          dirty={hasEdits(edits)}
          onSave={() => save.mutate(putOf(version, shown, withPrices), { onSuccess: () => setEdits(NO_EDITS) })}
          onReset={() => {
            save.reset();
            setEdits(NO_EDITS);
          }}
        />
      )}
      {/* The worksite this draft made, or the way to make it from the proposal kept. */}
      {draft.worksiteId !== null ? (
        <DaoWorksiteMade worksiteId={draft.worksiteId} />
      ) : (
        editable &&
        version !== null && <DaoValidate draft={draft} version={version} proposal={proposal} unsaved={hasEdits(edits) || open !== null} ClientPicker={ClientPicker} />
      )}
    </div>
  );
}

/** A value the API refused, by its path (`items.3.unit`, `sections.0.label`): its row, then its box. */
type Refused = ReadonlySet<string>;
function refusedPaths(error: unknown): Refused {
  return new Set(error instanceof ApiError && error.status === 400 ? (error.fields ?? []).map((field) => field.field) : []);
}

/** Why the corrections did not go: changed meanwhile — read again, the corrections kept over it — a value refused, or else. */
function saveFailure(error: unknown): 'stale' | 'invalid' | 'failed' {
  if (error instanceof ApiError && error.status === 409 && (error.fields ?? []).some((field) => field.code === 'form.errors.stale')) {
    return 'stale';
  }
  return error instanceof ApiError && error.status === 400 && (error.fields ?? []).length > 0 ? 'invalid' : 'failed';
}

function SaveBar({ pending, error, dirty, onSave, onReset }: { pending: boolean; error: unknown; dirty: boolean; onSave: () => void; onReset: () => void }) {
  const t = useTranslations('daoImports.review.edit');
  return (
    <div className="flex flex-col gap-2">
      {error !== null && error !== undefined && (
        <Alert tone="danger">{t(`errors.${saveFailure(error)}`)}</Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" loading={pending} disabled={!dirty} onClick={onSave}>
          {t('save')}
        </Button>
        <Button variant="ghost" disabled={pending} onClick={onReset}>
          {t('reset')}
        </Button>
      </div>
    </div>
  );
}

type FileNames = ReadonlyMap<string, { name: string; kind: DaoImportFileKind }>;

/**
 * Where a value was read: the file's name as text only, then its page in a
 * PDF, its part in a Word document — a workbook, its name alone — or that the
 * reading did not say.
 */
function Source({ source, fileNames }: { source: IDaoSource | null; fileNames: FileNames }) {
  const t = useTranslations('daoImports.review');
  if (!source) {
    return <span className="text-fg-muted">{t('noSource')}</span>;
  }
  const file = fileNames.get(source.fileId);
  // shared's one rule: a PDF's page, a Word document's part, a workbook by its name alone.
  const unit = file ? daoSourceUnit(file.kind) : 'none';
  const at = source.page;
  return (
    <span className="text-fg-muted">
      <bdi>{file?.name ?? t('unknownFile')}</bdi>
      {at !== null && unit !== 'none' && t(unit === 'part' ? 'part' : 'page', { page: at })}
    </span>
  );
}

const number = (value: number, locale: Locale) => new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(value);

function Facts({ proposal, fileNames, withPrices }: { proposal: IDaoProposal; fileNames: FileNames; withPrices: boolean }) {
  const t = useTranslations('contract.sheet');
  const r = useTranslations('daoImports.review');
  const locale = useLocale() as Locale;
  const { facts } = proposal;
  const percent = (permille: number) => t('percent', { value: number(permille / 10, locale) });
  const rows: { key: string; term: string; value: string | null; source: IDaoSource | null }[] = [
    { key: 'label', term: t('label'), value: facts.label?.value ?? null, source: facts.label?.source ?? null },
    { key: 'tenderNumber', term: t('tenderNumber'), value: facts.tenderNumber?.value ?? null, source: facts.tenderNumber?.source ?? null },
    { key: 'lot', term: t('lot'), value: facts.lot?.value ?? null, source: facts.lot?.source ?? null },
    { key: 'durationDays', term: t('durationDays'), value: facts.durationDays ? t('days', { count: facts.durationDays.value }) : null, source: facts.durationDays?.source ?? null },
    { key: 'orderToStartDate', term: t('orderToStartDate'), value: facts.orderToStartDate ? formatDate(facts.orderToStartDate.value, locale) : null, source: facts.orderToStartDate?.source ?? null },
    { key: 'vat', term: t('vat'), value: facts.vatPermille ? percent(facts.vatPermille.value) : null, source: facts.vatPermille?.source ?? null },
    { key: 'retention', term: t('retention'), value: facts.retentionPermille ? percent(facts.retentionPermille.value) : null, source: facts.retentionPermille?.source ?? null },
    { key: 'performanceBond', term: t('performanceBond'), value: facts.performanceBondPermille ? percent(facts.performanceBondPermille.value) : null, source: facts.performanceBondPermille?.source ?? null },
    { key: 'penaltyPerDay', term: t('penaltyPerDay'), value: facts.penaltyPerDayDivisor ? t('perDay', { divisor: number(facts.penaltyPerDayDivisor.value, locale) }) : null, source: facts.penaltyPerDayDivisor?.source ?? null },
    { key: 'penaltyCap', term: t('penaltyCap'), value: facts.penaltyCapPermille ? percent(facts.penaltyCapPermille.value) : null, source: facts.penaltyCapPermille?.source ?? null },
    { key: 'warrantyMonths', term: t('warrantyMonths'), value: facts.warrantyMonths ? t('months', { count: facts.warrantyMonths.value }) : null, source: facts.warrantyMonths?.source ?? null },
    { key: 'priceRevision', term: t('priceRevision'), value: facts.priceRevision ? t(facts.priceRevision.value ? 'revisable' : 'firm') : null, source: facts.priceRevision?.source ?? null },
  ];
  if (withPrices) {
    rows.push({ key: 'amountExclTax', term: r('amountExclTax'), value: proposal.amountExclTax ? formatAmount(proposal.amountExclTax.value, locale, 3) : null, source: proposal.amountExclTax?.source ?? null });
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{r('factsTitle')}</CardTitle>
      </CardHeader>
      <CardBody>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm md:grid-cols-2">
          {rows.map(({ key, term, value, source }) => (
            <div key={key} className="flex flex-col gap-0.5 border-b border-border pb-1">
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-fg-muted">{term}</dt>
                <dd dir="auto" className={value === null ? 'text-fg-muted' : undefined}>
                  {value ?? r('notRead')}
                </dd>
              </div>
              {value !== null && (
                <dd className="text-xs">
                  <Source source={source} fileNames={fileNames} />
                </dd>
              )}
            </div>
          ))}
        </dl>
      </CardBody>
    </Card>
  );
}

/** The line or the chapter whose boxes are open — one at a time. */
type OpenRow = { kind: 'item' | 'section'; index: number } | null;

interface ItemsEdit {
  edits: ProposalEdits;
  open: OpenRow;
  setOpen: (open: OpenRow) => void;
  onItem: (index: number, edit: ItemEdit | null) => void;
  onSection: (index: number, label: string | null) => void;
  refused: Refused;
}

function Items({ proposal, read, fileNames, withPrices, edit }: { proposal: IDaoProposal; read: IDaoProposal; fileNames: FileNames; withPrices: boolean; edit: ItemsEdit | null }) {
  const t = useTranslations('daoImports.review');
  const c = useTranslations('contract');
  const locale = useLocale() as Locale;
  // One line or one chapter open at a time: its boxes in place of its cells.
  // Held by the screen, which counts a line still being typed as not saved.
  const open = edit?.open ?? null;
  const setOpen = (next: OpenRow) => edit?.setOpen(next);
  const duplicated = new Set([...duplicateItemNumbers(proposal.items).values()].flat());
  const known = new Set(proposal.sections.map((section) => section.number));
  const groups: { key: string; at: number | null; title: string | null; source: IDaoSource | null; rows: { item: IDaoProposedItem; index: number }[] }[] = proposal.sections.map((section, at) => ({
    key: `s-${section.number}`,
    at,
    title: `${section.number} — ${section.label}`,
    source: section.source,
    rows: [],
  }));
  const outside: { item: IDaoProposedItem; index: number }[] = [];
  proposal.items.forEach((item, index) => {
    const at = item.section !== null && known.has(item.section) ? proposal.sections.findIndex((section) => section.number === item.section) : -1;
    (at >= 0 ? groups[at]!.rows : outside).push({ item, index });
  });
  if (outside.length > 0) {
    groups.push({ key: 'outside', at: null, title: proposal.sections.length > 0 ? t('outsideSections') : null, source: null, rows: outside });
  }
  const columns = (withPrices ? 7 : 5) + (edit ? 1 : 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('itemsTitle', { count: proposal.items.length })}</CardTitle>
      </CardHeader>
      <CardBody className="flex flex-col gap-3">
        {/* Without the prices, a line keeps its own by position: what is written in it is that line, never another's. */}
        {edit && !withPrices && proposal.items.length > 0 && <p className="text-sm text-fg-muted">{t('edit.pricesByPosition')}</p>}
        {proposal.items.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('noItems')}</p>
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>{c('number')}</TH>
                <TH>{c('label')}</TH>
                <TH>{c('unit')}</TH>
                <TH numeric>{c('contractQuantity')}</TH>
                {withPrices && <TH numeric>{c('unitPrice')}</TH>}
                {withPrices && <TH numeric>{c('contractValue')}</TH>}
                <TH>{t('source')}</TH>
                {edit && <TH>{t('edit.column')}</TH>}
              </tr>
            </THead>
            <tbody>
              {groups.map((group) => [
                group.title !== null &&
                  (edit && group.at !== null && open?.kind === 'section' && open.index === group.at ? (
                    <SectionForm
                      key={group.key}
                      columns={columns}
                      number={proposal.sections[group.at]!.number}
                      label={proposal.sections[group.at]!.label}
                      onApply={(label) => {
                        edit.onSection(group.at!, label);
                        setOpen(null);
                      }}
                      onCancel={() => setOpen(null)}
                    />
                  ) : (
                    <TRow key={group.key}>
                      <TD colSpan={columns - (edit ? 1 : 0)} className="bg-surface-muted font-medium">
                        <bdi>{group.title}</bdi>
                        {group.at !== null && (
                          <span className="ms-2 text-xs font-normal">
                            <Source source={group.source} fileNames={fileNames} />
                          </span>
                        )}
                        {edit && group.at !== null && (edit.edits.sections[group.at] !== undefined || edit.refused.has(`sections.${group.at}.label`)) && (
                          <Marked refused={edit.refused.has(`sections.${group.at}.label`)} />
                        )}
                      </TD>
                      {edit && (
                        <TD className="bg-surface-muted">
                          {group.at !== null && (
                            <Button size="sm" variant="ghost" disabled={open !== null} aria-label={t('edit.correctSection', { number: proposal.sections[group.at]!.number })} onClick={() => setOpen({ kind: 'section', index: group.at! })}>
                              {t('edit.correct')}
                            </Button>
                          )}
                        </TD>
                      )}
                    </TRow>
                  )),
                ...group.rows.map(({ item, index }) =>
                  edit && open?.kind === 'item' && open.index === index ? (
                    <ItemForm
                      key={`i-${index}`}
                      item={item}
                      withPrices={withPrices}
                      onApply={(next) => {
                        edit.onItem(index, next);
                        setOpen(null);
                      }}
                      onCancel={() => setOpen(null)}
                    />
                  ) : (
                  <TRow key={`i-${index}`}>
                    <TD>
                      <bdi>{item.number}</bdi>
                      {duplicated.has(index) && (
                        <span className="ms-2 text-xs font-medium text-danger">
                          {'⚠ '}
                          {t('duplicate')}
                        </span>
                      )}
                    </TD>
                    <TD>
                      <bdi>{item.label}</bdi>
                    </TD>
                    <TD>
                      <bdi>{item.unit}</bdi>
                    </TD>
                    <TD numeric>{number(item.contractQuantity, locale)}</TD>
                    {withPrices && <TD numeric>{formatAmount(item.unitPrice, locale, 3)}</TD>}
                    {withPrices && <TD numeric>{formatAmount(lineValue(item), locale, 3)}</TD>}
                    <TD className="text-xs">
                      <Source source={item.source} fileNames={fileNames} />
                    </TD>
                    {edit && (
                      <TD>
                        <div className="flex flex-wrap items-center gap-1">
                          <Button size="sm" variant="ghost" disabled={open !== null} aria-label={t('edit.correctItem', { number: item.number })} onClick={() => setOpen({ kind: 'item', index })}>
                            {t('edit.correct')}
                          </Button>
                          {(changedFields(read.items[index]!, edit.edits.items[index]).length > 0 || [...edit.refused].some((path) => path.startsWith(`items.${index}.`))) && (
                            <Marked refused={[...edit.refused].some((path) => path.startsWith(`items.${index}.`))} />
                          )}
                        </div>
                      </TD>
                    )}
                  </TRow>
                  ),
                ),
              ])}
            </tbody>
          </Table>
        )}
      </CardBody>
    </Card>
  );
}

/** A correction made and not saved yet — or a value the API refused, to correct again. */
function Marked({ refused }: { refused: boolean }) {
  const t = useTranslations('daoImports.review.edit');
  return <span className={refused ? 'ms-2 text-xs font-medium text-danger' : 'ms-2 text-xs font-medium text-signal'}>{t(refused ? 'refused' : 'changed')}</span>;
}

const BOXES: (keyof TypedItem)[] = ['number', 'label', 'unit', 'contractQuantity'];

/** A line opened: its four boxes in place of its cells, checked as the API will before it is applied. */
function ItemForm({ item, withPrices, onApply, onCancel }: { item: IDaoProposedItem; withPrices: boolean; onApply: (edit: ItemEdit) => void; onCancel: () => void }) {
  const t = useTranslations('daoImports.review.edit');
  const c = useTranslations('contract');
  const [row, setRow] = useState<TypedItem>(() => typedOf(item));
  const [problems, setProblems] = useState<Partial<Record<keyof TypedItem, ItemProblem>>>({});
  const apply = () => {
    const checked = checkItem(row);
    if ('problems' in checked) {
      setProblems(checked.problems);
      return;
    }
    onApply(checked.edit);
  };
  const label: Record<keyof TypedItem, string> = { number: c('number'), label: c('label'), unit: c('unit'), contractQuantity: c('contractQuantity') };
  return (
    <TRow>
      {BOXES.map((box) => (
        <TD key={box}>
          <input
            dir="auto"
            inputMode={box === 'contractQuantity' ? 'decimal' : undefined}
            aria-label={label[box]}
            aria-invalid={problems[box] !== undefined}
            value={row[box]}
            onChange={(event) => {
              setRow((before) => ({ ...before, [box]: event.target.value }));
              setProblems((before) => ({ ...before, [box]: undefined }));
            }}
            className="w-full rounded-control border border-border bg-surface px-2 py-1 text-sm"
          />
          {problems[box] && <p className="mt-1 text-xs text-danger">{t(`problems.${problems[box]}`)}</p>}
        </TD>
      ))}
      {withPrices && <TD />}
      {withPrices && <TD />}
      <TD />
      <TD>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="primary" onClick={apply}>
            {t('apply')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t('cancel')}
          </Button>
        </div>
      </TD>
    </TRow>
  );
}

/** A chapter opened: its label, the line's bound. Its number is the lines' link to it, never changed here. */
function SectionForm({ columns, number, label, onApply, onCancel }: { columns: number; number: string; label: string; onApply: (label: string) => void; onCancel: () => void }) {
  const t = useTranslations('daoImports.review.edit');
  const [typedLabel, setTypedLabel] = useState(label);
  const [problem, setProblem] = useState<'labelRequired' | 'labelTooLong' | null>(null);
  const apply = () => {
    const checked = checkSectionLabel(typedLabel);
    if ('problem' in checked) {
      setProblem(checked.problem);
      return;
    }
    onApply(checked.label);
  };
  return (
    <TRow>
      <TD colSpan={columns - 1} className="bg-surface-muted">
        <div className="flex items-center gap-2">
          <bdi className="font-medium">{number}</bdi>
          <input
            dir="auto"
            aria-label={t('sectionLabel', { number })}
            aria-invalid={problem !== null}
            value={typedLabel}
            onChange={(event) => {
              setTypedLabel(event.target.value);
              setProblem(null);
            }}
            className="w-full rounded-control border border-border bg-surface px-2 py-1 text-sm"
          />
        </div>
        {problem && <p className="mt-1 text-xs text-danger">{t(`problems.${problem}`)}</p>}
      </TD>
      <TD className="bg-surface-muted">
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="primary" onClick={apply}>
            {t('apply')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t('cancel')}
          </Button>
        </div>
      </TD>
    </TRow>
  );
}

/** A line's value as the totals count it: `contractTotals` of that line alone. */
const lineValue = (item: IDaoProposedItem) => contractTotals([item], null).exclTax;

function Totals({ proposal }: { proposal: IDaoProposal }) {
  const t = useTranslations('daoImports.review');
  const c = useTranslations('contract.importTotals');
  const locale = useLocale() as Locale;
  const computed = contractTotals(proposal.items, proposal.facts.vatPermille?.value ?? null);
  const money = (value: number | null | undefined) => formatAmount(value, locale, 3);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{c('title')}</CardTitle>
      </CardHeader>
      <CardBody>
        <Table>
          <THead>
            <tr>
              <TH>{c('title')}</TH>
              <TH numeric>{c('printed')}</TH>
              <TH numeric>{c('computed')}</TH>
              <TH>{t('gap')}</TH>
            </tr>
          </THead>
          <tbody>
            {(['exclTax', 'vat', 'inclTax'] as const).map((kind) => {
              const printed = proposal.printedTotals?.[kind]?.value ?? null;
              const differs = printed !== null && computed[kind] !== null && printed !== computed[kind];
              return (
                <TRow key={kind}>
                  <TD>{c(kind)}</TD>
                  <TD numeric>{money(printed)}</TD>
                  <TD numeric>{money(computed[kind])}</TD>
                  <TD className={differs ? 'font-medium text-danger' : 'text-fg-muted'}>{printed === null || computed[kind] === null ? '—' : differs ? `⚠ ${t('differs')}` : t('agrees')}</TD>
                </TRow>
              );
            })}
          </tbody>
        </Table>
      </CardBody>
    </Card>
  );
}

/**
 * What to look at twice before validating: shared's one rule
 * (`daoProposalWarnings`), the API's at validation too. Only a number twice
 * blocks; nothing that touches an amount without `budget:read`.
 */
function ReviewAlerts({ proposal, withPrices }: { proposal: IDaoProposal; withPrices: boolean }) {
  const t = useTranslations('daoImports.review.alerts');
  const warnings = daoProposalWarnings(proposal, { withPrices });
  const of = (code: string) => warnings.filter((warning) => warning.code === code);
  const lines = (code: string) => of(code).reduce((sum, warning) => sum + (warning.items?.length ?? 0), 0);
  const duplicates = of(DAO_PROPOSAL_WARNINGS.duplicateNumber).map((warning) => proposal.items[warning.items?.[0] ?? -1]?.number ?? '?');
  const noSource = lines(DAO_PROPOSAL_WARNINGS.noSource) + of(DAO_PROPOSAL_WARNINGS.noSource).filter((warning) => warning.field !== undefined).length;
  const alerts: { key: string; blocking: boolean; text: string }[] = [
    ...(duplicates.length > 0 ? [{ key: 'duplicates', blocking: true, text: t('duplicates', { count: duplicates.length, numbers: duplicates.join(', ') }) }] : []),
    ...(of(DAO_PROPOSAL_WARNINGS.totalMismatch).length > 0 ? [{ key: 'totals', blocking: false, text: t('totalsDiffer') }] : []),
    ...(of(DAO_PROPOSAL_WARNINGS.amountMismatch).length > 0 ? [{ key: 'amount', blocking: false, text: t('amountDiffers') }] : []),
    ...(lines(DAO_PROPOSAL_WARNINGS.zeroQuantity) > 0 ? [{ key: 'zero', blocking: false, text: t('zeroQuantity', { count: lines(DAO_PROPOSAL_WARNINGS.zeroQuantity) }) }] : []),
    ...(lines(DAO_PROPOSAL_WARNINGS.missingPrice) > 0 ? [{ key: 'noPrice', blocking: false, text: t('noPrice', { count: lines(DAO_PROPOSAL_WARNINGS.missingPrice) }) }] : []),
    ...(noSource > 0 ? [{ key: 'noSource', blocking: false, text: t('noSource', { count: noSource }) }] : []),
  ];
  if (alerts.length === 0) {
    return <Alert tone="success">{t('none')}</Alert>;
  }
  return (
    <Alert tone={alerts.some((alert) => alert.blocking) ? 'danger' : 'signal'}>
      <p className="font-medium">{t('title')}</p>
      <ul className="list-disc ps-5">
        {alerts.map((alert) => (
          <li key={alert.key}>{alert.text}</li>
        ))}
      </ul>
    </Alert>
  );
}
