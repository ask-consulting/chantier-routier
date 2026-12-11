import { createHash } from 'node:crypto';
import {
  daoSourceUnit,
  WORKSITE_CONTRACT_FIELDS,
  type DaoImportFileKind,
  type IContractImportLine,
  type IContractImportSection,
  type IDaoProposal,
  type IDaoSource,
  type IValidateDaoImport,
  type WorksiteContractFactField,
} from '@chantia/shared';
import type { WorksiteContractFacts } from '../../contract/domain/worksite-contract.port';

/** What the lock on a draft reads before a validation. */
export interface DaoValidationState {
  status: string;
  worksiteId: string | null;
  version: number;
  validateRequestId: string | null;
  validateDigest: string | null;
}

/** Why a validation is refused by the draft's state: in this order, the first that holds. */
export type DaoValidationRefusal = 'alreadyValidated' | 'requestIdTaken' | 'notReady' | 'stale';

/**
 * A validation sent again after a cut finds its own: the same key and body
 * answer the worksite made, the same key with another body is refused. A
 * draft validated says so before anything else — never « not ready ».
 */
export function validationVerdict(
  state: DaoValidationState,
  asked: { requestId: string; digest: string; version: number },
): { go: true } | { replay: string } | { refused: DaoValidationRefusal } {
  if (state.worksiteId !== null) {
    if (state.validateRequestId !== asked.requestId) {
      return { refused: 'alreadyValidated' };
    }
    return state.validateDigest === asked.digest ? { replay: state.worksiteId } : { refused: 'requestIdTaken' };
  }
  if (state.status !== 'ready') {
    return { refused: 'notReady' };
  }
  return state.version === asked.version ? { go: true } : { refused: 'stale' };
}

/** The body's fingerprint, its key left out: what « the same body » means, field by field, in a fixed order. */
export function validationDigest(body: IValidateDaoImport): string {
  const canonical = JSON.stringify([body.version, body.worksiteName, body.worksiteCode, body.clientId ?? null]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** Whether the proposal holds an amount: validating it then needs `budget:read` on every worksite. */
export function holdsPrices(proposal: IDaoProposal): boolean {
  return (proposal.amountExclTax?.value ?? null) !== null || proposal.items.some((item) => (item.unitPrice ?? null) !== null);
}

const FACT_FIELDS = WORKSITE_CONTRACT_FIELDS.filter((field): field is WorksiteContractFactField => field !== 'amountExclTax');

/** A source kept on the sheet, on a draft's file: its page counted in that file's unit. */
export interface DaoSheetSource {
  field: WorksiteContractFactField | 'amountExclTax';
  draftFileId: string;
  page: number;
}

/** What a validation writes, from the proposal kept: the sheet, its sources, then the schedule. */
export interface DaoValidationPlan {
  facts: WorksiteContractFacts;
  /** Null without one. */
  amountExclTax: number | null;
  sources: DaoSheetSource[];
  sections: IContractImportSection[];
  lines: IContractImportLine[];
}

/**
 * The proposal as the sheet and the schedule take it. A value read in the
 * Excel has no page: kept without a source, as a value typed in — never a
 * source pointing at a page that is not there. The sheet's label is the
 * contract's, else the worksite's name.
 */
export function validationPlan(proposal: IDaoProposal, files: readonly { id: string; kind: DaoImportFileKind }[], worksiteName: string): DaoValidationPlan {
  const kinds = new Map(files.map((file) => [file.id, file.kind]));
  const sources: DaoSheetSource[] = [];
  const keep = (field: DaoSheetSource['field'], source: IDaoSource | null) => {
    const kind = source ? kinds.get(source.fileId) : undefined;
    if (source && kind !== undefined && daoSourceUnit(kind) !== 'none' && source.page !== null) {
      sources.push({ field, draftFileId: source.fileId, page: source.page });
    }
  };
  const facts = {} as Record<WorksiteContractFactField, unknown>;
  for (const field of FACT_FIELDS) {
    const read = proposal.facts[field];
    facts[field] = read?.value ?? null;
    keep(field, read?.source ?? null);
  }
  facts.label ??= worksiteName;
  const amountExclTax = proposal.amountExclTax?.value ?? null;
  if (amountExclTax !== null) {
    keep('amountExclTax', proposal.amountExclTax?.source ?? null);
  }
  return {
    facts: facts as WorksiteContractFacts,
    amountExclTax,
    sources,
    sections: proposal.sections.map((section, index) => ({ key: section.number, number: section.number, label: section.label, row: index + 1 })),
    lines: proposal.items.map((item, index) => ({
      row: index + 1,
      number: item.number,
      label: item.label,
      unit: item.unit,
      contractQuantity: item.contractQuantity,
      ...((item.unitPrice ?? null) === null ? {} : { unitPrice: item.unitPrice! }),
      sectionKey: item.section,
    })),
  };
}
