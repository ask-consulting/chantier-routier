import {
  contractTotals,
  csvTextCell,
  DAO_EXPORT_COLUMNS,
  DAO_EXPORT_CSV,
  DAO_EXPORT_PRICE_COLUMNS,
  daoProposalWarnings,
  daoResumeWithoutAmounts,
  daoSourceUnit,
  lineValue,
  type IDaoProposal,
  type IDaoResume,
  type IDaoResumeSource,
  type IDaoResumeValue,
  type IDaoSource,
} from '@chantia/shared';
import type { DaoImportRecord } from '../domain/dao-import.port';

/**
 * A number as a French spreadsheet reads it: the decimal comma, no thousands
 * separator, never an exponent — `1200.5` is `1200,5`. Numbers come from the
 * proposal, never from a text cell: no formula can start one.
 */
export function csvNumber(value: number): string {
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }).replace('.', DAO_EXPORT_CSV.decimal);
}

/** Millimes as dinars, three decimals: `1234567` is `1234,567`. */
export function csvDinars(millimes: number): string {
  const sign = millimes < 0 ? '-' : '';
  const whole = Math.abs(millimes);
  return `${sign}${Math.trunc(whole / 1000)}${DAO_EXPORT_CSV.decimal}${String(whole % 1000).padStart(3, '0')}`;
}

/**
 * The schedule, line by line (docs/29): the fixed columns, then the unit
 * price and the line's amount — `lineValue`, quantity times price rounded to
 * the millime, a lump sum's as any — only with `budget:read`. A missing price
 * leaves both cells empty. UTF-8 with its BOM, `;`, CRLF.
 */
export function bordereauCsv(proposal: IDaoProposal, withPrices: boolean): string {
  const head = withPrices ? [...DAO_EXPORT_COLUMNS, ...DAO_EXPORT_PRICE_COLUMNS] : [...DAO_EXPORT_COLUMNS];
  const rows = proposal.items.map((item) => {
    const cells = [csvTextCell(item.section ?? ''), csvTextCell(item.number), csvTextCell(item.label), csvTextCell(item.unit), csvNumber(item.contractQuantity)];
    if (withPrices) {
      const price = item.unitPrice ?? null;
      cells.push(price === null ? '' : csvDinars(price), price === null ? '' : csvDinars(lineValue(item.contractQuantity, price)));
    }
    return cells.join(DAO_EXPORT_CSV.separator);
  });
  return DAO_EXPORT_CSV.bom + [head.join(DAO_EXPORT_CSV.separator), ...rows].map((row) => row + DAO_EXPORT_CSV.lineEnd).join('');
}

/**
 * The sheet as read (docs/29): each fact with its source said by the file's
 * name and its page or part, never a storage key nor a link; the counts; the
 * warnings; the amount and the totals. Always built whole: without
 * `budget:read`, shared's list of what shows (`daoResumeWithoutAmounts`) is
 * the one guard — no amount, total nor warning about money passes it, however
 * this function is written.
 */
export function daoResume(record: DaoImportRecord, proposal: IDaoProposal, withPrices: boolean, exportedAt: Date): IDaoResume {
  const files = new Map(record.files.map((file) => [file.id, file]));
  const sourceOf = (source: IDaoSource | null): IDaoResumeSource | null => {
    const file = source ? files.get(source.fileId) : undefined;
    return source && file ? { fileId: file.id, fileName: file.originalName, page: source.page, unit: daoSourceUnit(file.kind) } : null;
  };
  const valueOf = <T>(fact: { value: T; source: IDaoSource | null }): IDaoResumeValue<T> => ({ value: fact.value, source: sourceOf(fact.source) });
  const facts = Object.fromEntries(
    Object.entries(proposal.facts).flatMap(([name, fact]) => (fact ? [[name, valueOf(fact as { value: unknown; source: IDaoSource | null })]] : [])),
  ) as IDaoResume['facts'];
  const common = {
    format: 'chantia.dao-resume' as const,
    formatVersion: 1 as const,
    draftId: record.id,
    exportedAt: exportedAt.toISOString(),
    worksiteId: record.worksiteId,
    lot: record.lot,
    files: record.files.map((file) => ({ id: file.id, name: file.originalName, kind: file.kind, pages: file.pages, truncated: file.truncated })),
    facts,
    sectionCount: proposal.sections.length,
    itemCount: proposal.items.length,
    warnings: daoProposalWarnings(proposal, { withPrices: true }),
  };
  const amount = proposal.amountExclTax ?? null;
  const priced: IDaoResume = { ...common, withPrices: true, amountExclTax: amount ? valueOf(amount) : null, totals: contractTotals(proposal.items, proposal.facts.vatPermille?.value ?? null) };
  return withPrices ? priced : daoResumeWithoutAmounts(priced);
}
