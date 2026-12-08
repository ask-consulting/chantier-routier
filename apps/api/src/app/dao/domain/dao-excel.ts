import type { IContractImportPreview } from '@chantia/shared';

/**
 * A schedule of prices read from the tender's .xlsx by the import's own
 * reader, as a proposal's answer: no AI, no fact of the market — those are
 * the PDFs' (docs/29). No source either: a cell is not a page. A chapter
 * without a number holds no line in the proposal: its lines stand outside any.
 */
export function answerOfSchedule(preview: IContractImportPreview): unknown {
  const sections = preview.sections.filter((section) => section.number !== null);
  const numberOf = new Map(sections.map((section) => [section.key, section.number]));
  const total = (value: number | null | undefined) => (value === null || value === undefined ? null : { value, source: null });
  return {
    lots: [],
    facts: {},
    amountExclTax: null,
    sections: sections.map(({ number, label }) => ({ number, label, source: null })),
    items: preview.lines.map((line) => ({
      section: line.sectionKey === null ? null : (numberOf.get(line.sectionKey) ?? null),
      number: line.number,
      label: line.label,
      unit: line.unit,
      contractQuantity: line.contractQuantity,
      unitPrice: line.unitPrice ?? null,
      source: null,
    })),
    printedTotals: {
      exclTax: total(preview.printedTotals?.exclTax),
      vat: total(preview.printedTotals?.vat),
      inclTax: total(preview.printedTotals?.inclTax),
    },
  };
}
