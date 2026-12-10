'use client';

import { useLocale, useTranslations } from 'next-intl';
import { duplicateItemNumbers, contractTotals, type IDaoImport, type IDaoProposal, type IDaoProposedItem, type IDaoSource, daoProposalWarnings, DAO_PROPOSAL_WARNINGS, Permission, type DaoImportFileKind } from '@chantia/shared';
import { usePermissionEverywhere } from '@/features/auth';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { Alert, Card, CardBody, CardHeader, CardTitle, Table, TD, TH, THead, TRow } from '@/shared/ui';

/**
 * Screen 2 of docs/28 and docs/29: what a `ready` draft proposes, to check
 * before anything is made — the market sheet's facts, the schedule by
 * chapter, the totals (amounts only as the API sends them: under
 * `budget:read`, none otherwise) and what to look at twice. Each value says
 * where it was read. Read only here; corrections come next.
 */
export function DaoProposalReview({ draft, proposal }: { draft: IDaoImport; proposal: IDaoProposal }) {
  const fileNames: FileNames = new Map(draft.files.map((file) => [file.id, { name: file.originalName, kind: file.kind }]));
  // The rule the API applies, from the grant: `budget:read` on every worksite. The API leaves the amounts out otherwise.
  const withPrices = usePermissionEverywhere(Permission.BUDGET_READ);
  return (
    <div className="flex flex-col gap-section">
      <ReviewAlerts proposal={proposal} withPrices={withPrices} />
      <Facts proposal={proposal} fileNames={fileNames} withPrices={withPrices} />
      <Items proposal={proposal} fileNames={fileNames} withPrices={withPrices} />
      {withPrices && <Totals proposal={proposal} />}
    </div>
  );
}

type FileNames = ReadonlyMap<string, { name: string; kind: DaoImportFileKind }>;

/** Where in a file a value is: a PDF's page, a Word document's part, nothing in a workbook. Until shared's `daoSourceUnit`. */
const UNIT: Record<DaoImportFileKind, 'page' | 'part' | 'none'> = { pdf: 'page', docx: 'part', xlsx: 'none' };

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
  const unit = file ? UNIT[file.kind] : 'none';
  // `page` is a number until shared says it may be null (a workbook): either way, never « p. null ».
  const at = (source as { page: number | null }).page;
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

function Items({ proposal, fileNames, withPrices }: { proposal: IDaoProposal; fileNames: FileNames; withPrices: boolean }) {
  const t = useTranslations('daoImports.review');
  const c = useTranslations('contract');
  const locale = useLocale() as Locale;
  const duplicated = new Set([...duplicateItemNumbers(proposal.items).values()].flat());
  const known = new Set(proposal.sections.map((section) => section.number));
  const groups: { key: string; title: string | null; source: IDaoSource | null; rows: { item: IDaoProposedItem; index: number }[] }[] = proposal.sections.map((section) => ({
    key: `s-${section.number}`,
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
    groups.push({ key: 'outside', title: proposal.sections.length > 0 ? t('outsideSections') : null, source: null, rows: outside });
  }
  const columns = withPrices ? 7 : 5;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('itemsTitle', { count: proposal.items.length })}</CardTitle>
      </CardHeader>
      <CardBody>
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
              </tr>
            </THead>
            <tbody>
              {groups.map((group) => [
                group.title !== null && (
                  <TRow key={group.key}>
                    <TD colSpan={columns} className="bg-surface-muted font-medium">
                      <bdi>{group.title}</bdi>
                      {group.key !== 'outside' && (
                        <span className="ms-2 text-xs font-normal">
                          <Source source={group.source} fileNames={fileNames} />
                        </span>
                      )}
                    </TD>
                  </TRow>
                ),
                ...group.rows.map(({ item, index }) => (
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
                  </TRow>
                )),
              ])}
            </tbody>
          </Table>
        )}
      </CardBody>
    </Card>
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
