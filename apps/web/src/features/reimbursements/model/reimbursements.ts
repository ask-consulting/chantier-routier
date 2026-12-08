import { REIMBURSEMENT_ERRORS } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { ALL_READY } from '@/shared/config/readiness';

/**
 * « À rembourser » (docs/21 §3, step E): its routes come with E1. Until it is
 * merged the screen and its entry in Paramètres are not shown.
 */
export const REIMBURSEMENTS_READY = true as boolean;

/**
 * Paying back through the pay (step E2): recorded by the API already, but the
 * pay statement shows it only with E2. Until then, only « de la main à la main ».
 */
export const REIMBURSE_VIA_PAYROLL_READY: boolean = ALL_READY || false;

/** A name in a sentence: isolated, so a Latin name keeps its place in an Arabic one. */
export const isolate = (name: string) => `\u2068${name}\u2069`;

export type RecordRefusal = 'overOwed' | 'monthClosed' | 'notAWorker' | 'paidOnInFuture' | 'amount' | 'paidOn' | 'clientIdTaken' | 'gone' | 'failed';
export type CancelRefusal = 'alreadyCancelled' | 'monthClosed' | 'reason' | 'gone' | 'failed';

const fieldOf = (error: ApiError) => error.fields?.[0];

/**
 * Why paying back was refused, under `reimbursements.errors`. A DTO's own
 * refusal comes as `form.errors.<field>.<rule>`: read by its field.
 */
export function recordRefusal(error: unknown): RecordRefusal {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const field = fieldOf(error);
  switch (field?.code) {
    case REIMBURSEMENT_ERRORS.overOwed:
      return 'overOwed';
    case REIMBURSEMENT_ERRORS.monthClosed:
      return 'monthClosed';
    case REIMBURSEMENT_ERRORS.notAWorker:
      return 'notAWorker';
    case REIMBURSEMENT_ERRORS.paidOnInFuture:
      return 'paidOnInFuture';
    case REIMBURSEMENT_ERRORS.clientIdTaken:
      return 'clientIdTaken';
    default:
      break;
  }
  if (field?.field === 'amount') {
    return 'amount';
  }
  if (field?.field === 'paidOn') {
    return 'paidOn';
  }
  // The person no longer owed anything, or not of this company: nothing to pay back here.
  if (error.status === 404 || field?.field === 'userId') {
    return 'gone';
  }
  return 'failed';
}

export function cancelRefusal(error: unknown): CancelRefusal {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const field = fieldOf(error);
  if (field?.code === REIMBURSEMENT_ERRORS.alreadyCancelled) {
    return 'alreadyCancelled';
  }
  if (field?.code === REIMBURSEMENT_ERRORS.monthClosed) {
    return 'monthClosed';
  }
  if (field?.field === 'reason') {
    return 'reason';
  }
  return error.status === 404 ? 'gone' : 'failed';
}
