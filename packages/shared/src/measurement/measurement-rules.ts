/**
 * The rules of measurement statements (attachements, docs/02 §3.14) — pure,
 * so the API and the screens agree. Quantities are kept to the thousandth.
 */

import { MeasurementStatus } from '../enums/measurement.enums';
import type { IMeasurementStatement } from '../interfaces/measurement.interface';

/** Why a statement goes back to draft, or is recorded as signed on paper: one bound for the API and the screens. */
export const MEASUREMENT_REASON_MAX = 2000;

const thousandths = (value: number): number => Math.round(value * 1000);
const fromThousandths = (value: number): number => value / 1000;

/**
 * What the entries propose for an item: everything done to the period's end,
 * less what signed statements already kept. A cumulative, not a sum over the
 * period: an entry corrected after its period was signed shows here, by
 * itself, without reopening the signed one — and may make it negative.
 */
export function proposedQuantity(doneToEnd: number, keptBySigned: number): number {
  return fromThousandths(thousandths(doneToEnd) - thousandths(keptBySigned));
}

/** A line says why when it parts from the proposal, or deducts. */
export function lineNeedsNote(quantity: number, proposed: number): boolean {
  return thousandths(quantity) !== thousandths(proposed) || quantity < 0;
}

/** What signed statements and this one keep of an item, together, never below 0. */
export function keepsAtLeastNothing(keptBySigned: number, quantity: number): boolean {
  return thousandths(keptBySigned) + thousandths(quantity) >= 0;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Where the next statement starts: the day after the last one ends, so that
 * periods follow one another with no gap and no overlap. The first starts
 * with the worksite, or with its first entry when it has no start date, or
 * on its own last day.
 */
export function nextPeriodStart(
  lastEnd: string | null,
  first: { worksiteStart: string | null; firstEntry: string | null; periodEnd: string },
): string {
  if (lastEnd !== null) {
    return new Date(Date.parse(`${lastEnd}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
  }
  return first.worksiteStart ?? first.firstEntry ?? first.periodEnd;
}

/** No statement ends before this day, on a worksite with no start date. */
export const PERIOD_FLOOR = '2000-01-01';

/** The earliest day a statement may end: the worksite's start, never before `PERIOD_FLOOR`. */
export function earliestPeriodEnd(worksiteStart: string | null): string {
  return worksiteStart !== null && worksiteStart > PERIOD_FLOOR ? worksiteStart : PERIOD_FLOOR;
}

/**
 * The statements an outside party reads: those submitted to the client's
 * side, and those signed — never a draft, the company's work in progress.
 */
export const OUTSIDE_PARTY_STATUSES: readonly MeasurementStatus[] = [MeasurementStatus.SUBMITTED, MeasurementStatus.SIGNED];

/** The statuses a caller reads: all of them for the company's staff, the outside party's for an outside party. */
export function visibleStatuses(external: boolean): readonly MeasurementStatus[] {
  return external ? OUTSIDE_PARTY_STATUSES : [MeasurementStatus.DRAFT, ...OUTSIDE_PARTY_STATUSES];
}

/**
 * A statement as an outside party reads it, built field by field from those
 * it may read: a field added later is hidden from them until it is listed
 * here. What the statement claims, never the company's inside — neither the
 * quantities proposed from its own site records, nor why and by whom the
 * company took it back (an employee's name, an internal reason). The
 * engineer's own refusal stays: it is theirs. A signature on paper shows as
 * one, in the signer's name — never why the company recorded it so, nor who
 * did (hidden, provisional decision). Read by the client, provisional
 * decisions too: the statement's author (`createdByLabel`), and each line's
 * note — the company writes it for the client.
 */
export function forOutsideParty(statement: IMeasurementStatement): IMeasurementStatement {
  const companyReturn = !statement.returnedByEngineer;
  const seen: IMeasurementStatement = {
    id: statement.id,
    worksiteId: statement.worksiteId,
    number: statement.number,
    periodStart: statement.periodStart,
    periodEnd: statement.periodEnd,
    status: statement.status,
    version: statement.version,
    createdByLabel: statement.createdByLabel,
    submittedAt: statement.submittedAt,
    signedAt: statement.signedAt,
    signatureMode: statement.signatureMode,
    signerName: statement.signerName,
    signatureReason: null,
    recordedByLabel: null,
    returnReason: companyReturn ? null : statement.returnReason,
    returnedByLabel: companyReturn ? null : statement.returnedByLabel,
    returnedByEngineer: statement.returnedByEngineer,
  };
  if (statement.lines) {
    seen.lines = statement.lines.map((line) => ({
      contractItemId: line.contractItemId,
      number: line.number,
      label: line.label,
      unit: line.unit,
      quantity: line.quantity,
      note: line.note,
    }));
  }
  return seen;
}
