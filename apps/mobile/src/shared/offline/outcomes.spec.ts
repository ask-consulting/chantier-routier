import {
  ApiError,
  CONSUMPTION_ERRORS,
  CONTROL_ERRORS,
  EQUIPMENT_LOG_ERRORS,
  EXPENSE_ERRORS,
  JOURNAL_ERRORS,
  PROGRESS_ERRORS,
  QUANTITY_ERRORS,
} from '@chantia/shared';
import { outcomeOf as attendance } from '@/features/attendance/offline/queue';
import { outcomeOf as consumption } from '@/features/consumptions/offline/queue';
import { CLIENT_ID_TAKEN } from '@/features/deliveries/model/delivery';
import { outcomeOf as delivery } from '@/features/deliveries/offline/queue';
import { outcomeOf as equipment } from '@/features/equipment-day/offline/queue';
import { outcomeOf as expense } from '@/features/expenses/offline/queue';
import { outcomeOf as journal } from '@/features/journal/offline/queue';
import { outcomeOf as quantity } from '@/features/quantities/offline/queue';
import { outcomeOf as control } from '@/features/worksites/offline/control-queue';
import { outcomeOf as done } from '@/features/worksites/offline/done-queue';
import { NetworkError, SessionChangedError } from '@/shared/api/http-client';

/**
 * Each queue's own reading of a failed send, side by side (the tech lead's
 * list): a 401 keeps the write for the account, never refuses nor retries it;
 * a 409 for a key already used never sends it again under that key; no answer
 * or a server error tries it again later, under the same key.
 */
const QUEUES: { name: string; outcome: (error: unknown) => { kind: string }; clientIdTaken: string }[] = [
  // A tap is a state put under its worker and day, no key: sent again, the same state. A 409 is still never tried again.
  { name: 'attendance', outcome: attendance, clientIdTaken: 'form.errors.conflict' },
  { name: 'consumption', outcome: (error) => consumption(error), clientIdTaken: CONSUMPTION_ERRORS.clientIdTaken },
  { name: 'delivery', outcome: delivery, clientIdTaken: CLIENT_ID_TAKEN },
  { name: 'equipment', outcome: equipment, clientIdTaken: EQUIPMENT_LOG_ERRORS.clientIdTaken },
  { name: 'expense', outcome: (error) => expense(error, 0), clientIdTaken: EXPENSE_ERRORS.clientIdTaken },
  { name: 'journal', outcome: (error) => journal(error, 0), clientIdTaken: JOURNAL_ERRORS.clientIdTaken },
  { name: 'quantity', outcome: quantity, clientIdTaken: QUANTITY_ERRORS.clientIdTaken },
  { name: 'control', outcome: (error) => control(error, 0), clientIdTaken: CONTROL_ERRORS.clientIdTaken },
  { name: 'done', outcome: done, clientIdTaken: PROGRESS_ERRORS.clientIdTaken },
];

// The roll call's queue is its own; the others stop in `useWriteQueue`, before this reading.
it('the attendance queue, the session over before the tap left: kept for the account', () => {
  expect(attendance(new SessionChangedError())).toEqual({ kind: 'session' });
});

describe.each(QUEUES)('the $name queue, a failed send', ({ outcome, clientIdTaken }) => {
  it('a 401: kept for the account — neither refused nor tried later', () => {
    expect(outcome(new ApiError(401, 'Unauthorized'))).toEqual({ kind: 'session' });
  });

  it('a 409, the key holding another write: never sent again under it', () => {
    const kind = outcome(new ApiError(409, 'Conflict', [{ field: 'clientId', code: clientIdTaken, message: 'x' }])).kind;
    expect(['retry', 'resendPhotos', 'resendReceipt', 'sent', 'session']).not.toContain(kind);
  });

  it.each([
    ['no answer', new NetworkError(false)],
    ['no answer in time', new NetworkError(true)],
    ['a server error', new ApiError(503, 'Unavailable')],
    ['a limit', new ApiError(429, 'Too many')],
  ])('%s: tried again later, under the same key', (_case, error) => {
    expect(outcome(error)).toEqual({ kind: 'retry' });
  });
});
