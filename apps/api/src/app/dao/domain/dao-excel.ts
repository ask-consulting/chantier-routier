import type { IContractImportPreview } from '@chantia/shared';

/**
 * A schedule of prices read from the tender's .xlsx by the import's own
 * reader, as a proposal's answer: no AI, no fact of the market — those are
 * the PDFs' (docs/29). Each value says it was read in that workbook, and no
 * more: a cell is not a page (`daoSourceUnit` is `none`). A chapter without a
 * number holds no line in the proposal: its lines stand outside any.
 */
export function answerOfSchedule(preview: IContractImportPreview, fileId: string): unknown {
  const source = { fileId, page: null };
  const sections = preview.sections.filter((section) => section.number !== null);
  const numberOf = new Map(sections.map((section) => [section.key, section.number]));
  const total = (value: number | null | undefined) => (value === null || value === undefined ? null : { value, source });
  return {
    lots: [],
    facts: {},
    amountExclTax: null,
    sections: sections.map(({ number, label }) => ({ number, label, source })),
    items: preview.lines.map((line) => ({
      section: line.sectionKey === null ? null : (numberOf.get(line.sectionKey) ?? null),
      number: line.number,
      label: line.label,
      unit: line.unit,
      contractQuantity: line.contractQuantity,
      unitPrice: line.unitPrice ?? null,
      source,
    })),
    printedTotals: {
      exclTax: total(preview.printedTotals?.exclTax),
      vat: total(preview.printedTotals?.vat),
      inclTax: total(preview.printedTotals?.inclTax),
    },
  };
}
