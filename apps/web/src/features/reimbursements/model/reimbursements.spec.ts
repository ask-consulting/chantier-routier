import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import { EXPENSE_REASON_MAX } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import fr from '../../../../messages/fr.json';
import ar from '../../../../messages/ar.json';
import { cancelRefusal, recordRefusal } from './reimbursements';

const refused = (status: number, field: string, code: string) => new ApiError(status, 'x', [{ field, code, message: 'x' }]);

describe('the refusals of a paying back (REIMBURSEMENT_ERRORS)', () => {
  it('reads each declared code, and a DTO refusal by its field', () => {
    expect(recordRefusal(refused(409, 'amount', 'reimbursements.errors.overOwed'))).toBe('overOwed');
    expect(recordRefusal(refused(409, 'paidOn', 'reimbursements.errors.monthClosed'))).toBe('monthClosed');
    expect(recordRefusal(refused(400, 'via', 'reimbursements.errors.notAWorker'))).toBe('notAWorker');
    expect(recordRefusal(refused(400, 'paidOn', 'reimbursements.errors.paidOnInFuture'))).toBe('paidOnInFuture');
    expect(recordRefusal(refused(409, 'clientId', 'reimbursements.errors.clientIdTaken'))).toBe('clientIdTaken');
    expect(recordRefusal(refused(400, 'amount', 'form.errors.amount.max'))).toBe('amount');
    expect(recordRefusal(refused(400, 'userId', 'form.errors.invalid'))).toBe('gone');
    expect(recordRefusal(new Error('x'))).toBe('failed');
    expect(cancelRefusal(refused(409, 'id', 'reimbursements.errors.alreadyCancelled'))).toBe('alreadyCancelled');
    expect(cancelRefusal(refused(400, 'reason', 'form.errors.reason.isNotEmpty'))).toBe('reason');
  });

  it('says the reason’s bound from the contract, never written in the message', () => {
    for (const messages of [fr, ar]) {
      const t = createTranslator({ locale: 'fr', messages, namespace: 'reimbursements.errors' });
      expect(t('reason', { max: EXPENSE_REASON_MAX })).toContain(String(EXPENSE_REASON_MAX));
      expect(messages.reimbursements.errors.reason).not.toMatch(/500/);
    }
  });

  it('has every message in French and in Arabic', () => {
    for (const messages of [fr, ar]) {
      const t = createTranslator({ locale: 'fr', messages, namespace: 'reimbursements.errors' });
      for (const key of ['overOwed', 'monthClosed', 'notAWorker', 'paidOnInFuture', 'amount', 'paidOn', 'clientIdTaken', 'gone', 'failed', 'alreadyCancelled', 'reason'] as const) {
        expect(t(key, { max: 500 })).not.toMatch(/^reimbursements\./);
      }
    }
  });
});
