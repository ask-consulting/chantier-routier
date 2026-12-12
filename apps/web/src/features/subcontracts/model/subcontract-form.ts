import {
  isSubcontractAmount,
  isSubcontractPercent,
  isSubcontractRetentionRate,
  saysSomething,
  SUBCONTRACT_ERRORS,
  SUBCONTRACT_LABEL_MAX,
  SUBCONTRACT_PROGRESS_GAP_POINTS,
  SUBCONTRACT_REASON_MAX,
  TASK_PATH_SEPARATOR,
  type ICreateSubcontract,
  type ICreateSubcontractStatement,
  type ISubcontract,
  type IUpdateSubcontract,
  type IWorksiteTask,
} from '@chantia/shared';
import { toStoredAmount } from '@/shared/lib/currency';
import { typed } from '@/shared/lib/typed';

/** A problem said under its field: a message key of the `subcontracts.errors` namespace. */
export interface FormProblem<Field extends string> {
  field: Field;
  key: string;
}

/** The API's codes as message keys: `subcontracts.errors.percentRange` is `percentRange`. */
const CODE_KEYS: Record<string, string> = Object.fromEntries(
  Object.entries(SUBCONTRACT_ERRORS).map(([key, code]) => [code, key]),
);

/** A refusal's code as a message key; one this screen does not know says the form is wrong, never the raw code. */
export const subcontractErrorKey = (code: string): string => CODE_KEYS[code] ?? 'invalid';

/** The spaces the app itself writes between thousands, and the marks it isolates an amount with: both come along when one is copied. */
const THOUSANDS = /^\d{1,3}([ \u00a0\u202f]\d{3})+([.,]\d{1,3})?$/;
const MARKS = /[\u2066-\u2069\u200e\u200f]/g;
/** « 10.000 »: ten dinars to this app, ten thousand to whoever groups by points. Neither is guessed on a contract. */
const TWO_READINGS = /^\d{1,3}\.\d{3}$/;

/** An amount as typed or as the app shows it (« 10 000,500 »), in the API's minor units — or why it was not read. */
export function readAmount(typedAmount: string): { stored: number } | { key: 'amountUnclear' | 'amountUnread' | 'amountRange' } {
  const said = typedAmount.replace(MARKS, '').trim();
  if (TWO_READINGS.test(said)) {
    return { key: 'amountUnclear' };
  }
  const amount = typed(THOUSANDS.test(said) ? said.replace(/[ \u00a0\u202f]/g, '') : said, 0);
  if (amount === null) {
    return { key: said === '' ? 'amountRange' : 'amountUnread' };
  }
  const stored = toStoredAmount(amount);
  return isSubcontractAmount(stored) ? { stored } : { key: 'amountRange' };
}

/** That amount, or `null`: shown back before it is sent. */
export function storedAmount(typedAmount: string): number | null {
  const read = readAmount(typedAmount);
  return 'stored' in read ? read.stored : null;
}

/** A rate typed in percent (« 5 », « 2,5 »), in basis points; empty is 0 — no rate is proposed (docs/35 §7). */
export function retentionBp(typedRate: string): number | null {
  if (typedRate.trim() === '') {
    return 0;
  }
  const percent = typed(typedRate, 0);
  if (percent === null) {
    return null;
  }
  const bp = Math.round(percent * 100);
  // Two decimals of a percent at most: a basis point is the smallest step stored.
  return Math.abs(percent * 100 - bp) < 1e-9 && isSubcontractRetentionRate(bp) ? bp : null;
}

export interface ContractDraft {
  supplierId: string;
  label: string;
  amount: string;
  retention: string;
  taskIds: string[];
}

export type ContractField = 'supplierId' | 'label' | 'amount' | 'retention' | 'taskIds' | 'form';

export function contractProblems(draft: ContractDraft): FormProblem<ContractField>[] {
  const problems: FormProblem<ContractField>[] = [];
  if (draft.supplierId === '') {
    problems.push({ field: 'supplierId', key: 'supplierRequired' });
  }
  const label = draft.label.trim();
  // As the API: « ... » names nothing, no more than an empty field.
  if (!saysSomething(label)) {
    problems.push({ field: 'label', key: 'labelRequired' });
  } else if (label.length > SUBCONTRACT_LABEL_MAX) {
    problems.push({ field: 'label', key: 'tooLong' });
  }
  const amount = readAmount(draft.amount);
  if ('key' in amount) {
    problems.push({ field: 'amount', key: amount.key });
  }
  if (retentionBp(draft.retention) === null) {
    problems.push({ field: 'retention', key: 'retentionRange' });
  }
  if (draft.taskIds.length === 0) {
    problems.push({ field: 'taskIds', key: 'tasksRequired' });
  }
  return problems;
}

/** The body of the creation; call it once `contractProblems` is empty. */
export function contractBody(draft: ContractDraft, requestId: string): ICreateSubcontract {
  return {
    requestId,
    supplierId: draft.supplierId,
    label: draft.label.trim(),
    amount: storedAmount(draft.amount)!,
    retentionRateBp: retentionBp(draft.retention)!,
    taskIds: [...draft.taskIds],
  };
}

export interface StatementDraft {
  percent: string;
  on: string;
  reason: string;
}

export type StatementField = 'percent' | 'on' | 'reason' | 'form';

const percentOf = (typedPercent: string): number | null => {
  const trimmed = typedPercent.trim();
  return /^\d{1,3}$/.test(trimmed) && isSubcontractPercent(Number(trimmed)) ? Number(trimmed) : null;
};

/**
 * What would be refused, said before sending. A percent lower than the last
 * statement's needs a reason (`percentDownNeedsReason`): it may go down — a
 * statement is fixed, a correction is a new one — but never in silence.
 */
export function statementProblems(draft: StatementDraft, last: { percent: number } | null, todayIs: string): FormProblem<StatementField>[] {
  const problems: FormProblem<StatementField>[] = [];
  const percent = percentOf(draft.percent);
  if (percent === null) {
    problems.push({ field: 'percent', key: 'percentRange' });
  }
  if (draft.on === '') {
    problems.push({ field: 'on', key: 'onRequired' });
  } else if (draft.on > todayIs) {
    problems.push({ field: 'on', key: 'onInFuture' });
  }
  const reason = draft.reason.trim();
  if (reason.length > SUBCONTRACT_REASON_MAX) {
    problems.push({ field: 'reason', key: 'tooLong' });
  } else if (!saysSomething(reason) && percent !== null && last !== null && percent < last.percent) {
    problems.push({ field: 'reason', key: 'percentDownNeedsReason' });
  }
  return problems;
}

/** `basedOn`: the newest statement read, `null` for the first — another one in between gives 409 `statementChanged`. */
export function statementBody(draft: StatementDraft, basedOn: string | null, requestId: string): ICreateSubcontractStatement {
  const reason = draft.reason.trim();
  return { requestId, basedOn, percent: percentOf(draft.percent)!, on: draft.on, reason: reason === '' ? null : reason };
}

export interface AmendmentDraft {
  amount: string;
  reason: string;
}

export type AmendmentField = 'amount' | 'reason' | 'form';

/**
 * An amendment, offered only to whoever reads the money: the amount below
 * what is certified is said here, since this caller may know it — the API's
 * own refusal (`amountBelowCertified`) comes only with `budget:read` too.
 */
export function amendmentProblems(draft: AmendmentDraft, certified: number | undefined): FormProblem<AmendmentField>[] {
  const problems: FormProblem<AmendmentField>[] = [];
  const amount = readAmount(draft.amount);
  if ('key' in amount) {
    problems.push({ field: 'amount', key: amount.key });
  } else if (certified !== undefined && amount.stored < certified) {
    problems.push({ field: 'amount', key: 'amountBelowCertified' });
  }
  const reason = draft.reason.trim();
  if (!saysSomething(reason)) {
    problems.push({ field: 'reason', key: 'amendmentNeedsReason' });
  } else if (reason.length > SUBCONTRACT_REASON_MAX) {
    problems.push({ field: 'reason', key: 'tooLong' });
  }
  return problems;
}

export function amendmentBody(draft: AmendmentDraft, version: number): IUpdateSubcontract {
  return { version, amount: storedAmount(draft.amount)!, amendmentReason: draft.reason.trim() };
}

/** A lowest line of the planning, as a contract covers it: its path, and its progress (docs/27). */
export interface LeafLine {
  id: string;
  label: string;
  progress: number;
}

/** The lowest lines, in the planning's order, each named by its path — the only ones a contract may cover (`taskNotLeaf`). */
export function leafLines(tasks: readonly IWorksiteTask[], above: readonly string[] = []): LeafLine[] {
  return tasks.flatMap((task) => {
    const path = [...above, task.label];
    return task.children.length === 0 ? [{ id: task.id, label: path.join(TASK_PATH_SEPARATOR), progress: task.progress }] : leafLines(task.children, path);
  });
}

/**
 * The planning's progress over the lines a contract covers: their plain
 * mean, rounded; `null` when none of them is in the plan read. Not weighted —
 * a contract's lines carry no weight of their own (provisional, docs/35 §3.3).
 */
export function planningProgress(taskIds: readonly string[], leaves: readonly LeafLine[]): number | null {
  const covered = leaves.filter((leaf) => taskIds.includes(leaf.id));
  if (covered.length === 0) {
    return null;
  }
  return Math.round(covered.reduce((sum, leaf) => sum + leaf.progress, 0) / covered.length);
}

/** More than 20 points between what is stated and what the planning says: shown, never corrected (docs/35 §3.3). */
export function progressGap(stated: number, planning: number | null): boolean {
  return planning !== null && Math.abs(stated - planning) > SUBCONTRACT_PROGRESS_GAP_POINTS;
}

/** What is still to come under the contract, when its money was sent: amount − certified. */
export function toCommit(contract: Pick<ISubcontract, 'amount' | 'certified'>): number | undefined {
  return contract.amount === undefined || contract.certified === undefined ? undefined : contract.amount - contract.certified;
}

/** A name typed by somebody, inside a sentence of the other script: isolated, so it cannot turn the sentence around. */
export const isolate = (text: string): string => `\u2068${text}\u2069`;
