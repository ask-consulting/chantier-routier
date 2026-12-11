import { describe, expect, it } from 'vitest';
import { AbsenceKind, AbsencePart, type IAttendanceEntry } from '@chantia/shared';
import { absencePayload, partsFor, tapPayload, tapRemovesAbsence, withKind, withPart } from './absence';

type Row = Pick<IAttendanceEntry, 'present' | 'absence' | 'updatedAt'>;
const READ = '2026-12-11T08:00:00.000Z';
const row = (over: Partial<Row>): Row => ({ present: false, absence: null, updatedAt: READ, ...over });
const paid = (part: AbsencePart) => ({ kind: AbsenceKind.PAID_LEAVE, part });

describe('the absence on a roll call row (docs/21, step B)', () => {
  it('offers a whole day or half when absent, half only when present, nothing before the tap', () => {
    expect(partsFor(row({}))).toEqual([AbsencePart.FULL, AbsencePart.HALF]);
    expect(partsFor(row({ present: true }))).toEqual([AbsencePart.HALF]);
    expect(partsFor(row({ present: null }))).toEqual([]);
  });

  it('keeps the part of a kind changed when it still fits — a whole day absent, half a day present by default', () => {
    expect(withKind(row({}), AbsenceKind.UNPAID_LEAVE)).toEqual({ kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL });
    expect(withKind(row({ absence: paid(AbsencePart.HALF) }), AbsenceKind.UNPAID_LEAVE)).toEqual({ kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF });
    expect(withKind(row({ present: true }), AbsenceKind.PAID_LEAVE)).toEqual(paid(AbsencePart.HALF));
    expect(withKind(row({ present: null }), AbsenceKind.PAID_LEAVE)).toBeNull();
    // A part needs a kind; a whole day never goes with present.
    expect(withPart(row({}), AbsencePart.HALF)).toBeNull();
    expect(withPart(row({ absence: paid(AbsencePart.FULL) }), AbsencePart.HALF)).toEqual(paid(AbsencePart.HALF));
    expect(withPart(row({ present: true, absence: paid(AbsencePart.HALF) }), AbsencePart.FULL)).toBeNull();
  });

  it('sends the presence as recorded, with the absence — `null` takes the reason off', () => {
    expect(absencePayload(row({}), paid(AbsencePart.FULL))).toEqual({ present: false, absence: paid(AbsencePart.FULL) });
    expect(absencePayload(row({ absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL } }), null)).toEqual({ present: false, absence: null });
    expect(absencePayload(row({ present: true }), paid(AbsencePart.HALF))).toEqual({ present: true, absence: paid(AbsencePart.HALF) });
    expect(absencePayload(row({ present: null }), paid(AbsencePart.FULL))).toBeNull();
  });

  it('changes a leave in any way only with the version read — never without', () => {
    const leave = row({ absence: { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL } });
    expect(absencePayload(leave, null)).toEqual({ present: false, absence: null, expectedUpdatedAt: READ });
    expect(absencePayload(leave, { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL })).toMatchObject({ expectedUpdatedAt: READ });
    // Another leave, or another part of it: the version too (leaveChangeNeedsVersion).
    expect(absencePayload(leave, paid(AbsencePart.FULL))).toMatchObject({ expectedUpdatedAt: READ });
    expect(absencePayload(leave, { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.HALF })).toMatchObject({ expectedUpdatedAt: READ });
    // The same leave again changes nothing: no version asked.
    expect(absencePayload(leave, { kind: AbsenceKind.UNPAID_LEAVE, part: AbsencePart.FULL })).not.toHaveProperty('expectedUpdatedAt');
    expect(absencePayload({ ...leave, updatedAt: null }, null)).toBeNull();
    expect(absencePayload({ ...leave, updatedAt: undefined }, null)).toBeNull();
  });

  it('sends a tap with the version read when it takes a whole day of leave off — and only then', () => {
    expect(tapPayload(row({ absence: paid(AbsencePart.FULL) }), true)).toEqual({ present: true, expectedUpdatedAt: READ });
    expect(tapPayload(row({ absence: paid(AbsencePart.FULL) }), true, 't-1')).toEqual({ present: true, taskId: 't-1', expectedUpdatedAt: READ });
    // Half a day of leave stays, an absence « not justified » is no leave, an absent tap changes no leave: nothing more.
    expect(tapPayload(row({ absence: paid(AbsencePart.HALF) }), true)).toEqual({ present: true });
    expect(tapPayload(row({ absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.FULL } }), true)).toEqual({ present: true });
    expect(tapPayload(row({ absence: paid(AbsencePart.FULL) }), false)).toEqual({ present: false });
    expect(tapPayload(row({}), true, null)).toEqual({ present: true, taskId: null });
    // The version not read: sent as it is, for the API to refuse and the day to be read again.
    expect(tapPayload(row({ absence: paid(AbsencePart.FULL), updatedAt: null }), true)).toEqual({ present: true });
  });

  it('says a tap on « Present » takes a whole day of absence off — and keeps half a day', () => {
    expect(tapRemovesAbsence(row({ absence: paid(AbsencePart.FULL) }), true)).toBe(true);
    expect(tapRemovesAbsence(row({ absence: paid(AbsencePart.HALF) }), true)).toBe(false);
    expect(tapRemovesAbsence(row({ absence: paid(AbsencePart.FULL) }), false)).toBe(false);
  });
});
