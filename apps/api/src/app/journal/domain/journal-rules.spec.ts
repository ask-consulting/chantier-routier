import { describe, expect, it } from 'vitest';
import { boundNotedAt, canonicalJson, isCalendarDay, journalDays, requestDigest, tunisDay, writableDay } from './journal-rules';

/** 2026-12-05, 23:30 in Tunis (22:30 UTC). */
const LATE_EVENING = new Date('2026-12-05T22:30:00Z');

describe('the day in Tunis', () => {
  it('is Tunis’s, not the server’s: 23:30 UTC is already tomorrow there', () => {
    expect(tunisDay(new Date('2026-12-05T22:59:59Z'))).toBe('2026-12-05');
    expect(tunisDay(new Date('2026-12-05T23:00:00Z'))).toBe('2026-12-06');
  });

  it('knows a day of the calendar', () => {
    expect(isCalendarDay('2026-02-28')).toBe(true);
    for (const wrong of ['2026-02-30', '2026-13-01', '05/12/2026', '2026-12-5', '']) {
      expect(isCalendarDay(wrong)).toBe(false);
    }
  });
});

describe('the day a note is written on (rule 2)', () => {
  it('keeps today and any day before', () => {
    expect(writableDay('2026-12-05', LATE_EVENING)).toEqual({ date: '2026-12-05', adjusted: false });
    expect(writableDay('2026-11-01', LATE_EVENING)).toEqual({ date: '2026-11-01', adjusted: false });
  });

  it('brings tomorrow back to today, and says so — a phone ahead just after midnight', () => {
    expect(writableDay('2026-12-06', LATE_EVENING)).toEqual({ date: '2026-12-05', adjusted: true });
  });

  it('refuses further', () => {
    expect(writableDay('2026-12-07', LATE_EVENING)).toBeNull();
  });
});

describe('the time of a note (rule 3)', () => {
  const received = new Date('2026-12-05T15:00:00Z');

  it('keeps a time inside its day and before it was received', () => {
    const sent = new Date('2026-12-05T08:00:00Z');
    expect(boundNotedAt(sent, '2026-12-05', received)).toEqual({ notedAt: sent, adjusted: false });
  });

  it('brings one before the day to its first instant, in Tunis', () => {
    expect(boundNotedAt(new Date('2026-12-04T10:00:00Z'), '2026-12-05', received)).toEqual({
      notedAt: new Date('2026-12-04T23:00:00.000Z'),
      adjusted: true,
    });
  });

  it('never after it was received — a phone ahead', () => {
    expect(boundNotedAt(new Date('2026-12-05T18:00:00Z'), '2026-12-05', received)).toEqual({ notedAt: received, adjusted: true });
  });

  it('on a past day, no later than its last instant, in Tunis', () => {
    expect(boundNotedAt(new Date('2026-12-03T12:00:00Z'), '2026-12-02', received)).toEqual({
      notedAt: new Date('2026-12-02T22:59:59.999Z'),
      adjusted: true,
    });
  });
});

describe('the days of the list', () => {
  it('gives the last 31 days by default, newest first, today included', () => {
    const days = journalDays(undefined, undefined, LATE_EVENING)!;
    expect(days).toHaveLength(31);
    expect(days[0]).toBe('2026-12-05');
    expect(days[30]).toBe('2026-11-05');
  });

  it('leaves the future out, and refuses what is not a span of 31 days at most', () => {
    expect(journalDays('2026-12-04', '2026-12-09', LATE_EVENING)).toEqual(['2026-12-05', '2026-12-04']);
    expect(journalDays('2026-12-07', '2026-12-09', LATE_EVENING)).toEqual([]);
    expect(journalDays('2026-12-05', '2026-12-04', LATE_EVENING)).toBeNull();
    expect(journalDays('2026-11-04', '2026-12-05', LATE_EVENING)).toBeNull();
    expect(journalDays('2026-11-05', '2026-12-05', LATE_EVENING)).toHaveLength(31);
    expect(journalDays('hier', undefined, LATE_EVENING)).toBeNull();
  });
});

describe('the digest a replay is recognised by', () => {
  const note = {
    date: '2026-12-05',
    kind: 'incident',
    text: 'Fuite sur la conduite',
    taskId: null,
    photoFileIds: ['b', 'a'],
    correctsEntryId: null,
    notedAt: '2026-12-05T08:00:00.000Z',
  };

  it('is the same for two bodies equal but for the order of their keys', () => {
    const reordered = Object.fromEntries(Object.entries(note).reverse()) as typeof note;
    expect(canonicalJson(reordered)).toBe(canonicalJson(note));
    expect(requestDigest(reordered)).toBe(requestDigest(note));
    expect(requestDigest(note)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes with anything said — the text, the day in the address, the photos’ order', () => {
    const digest = requestDigest(note);
    expect(requestDigest({ ...note, text: 'Fuite sur la conduite.' })).not.toBe(digest);
    expect(requestDigest({ ...note, date: '2026-12-06' })).not.toBe(digest);
    expect(requestDigest({ ...note, photoFileIds: ['a', 'b'] })).not.toBe(digest);
    expect(requestDigest({ ...note, notedAt: '2026-12-05T08:00:01.000Z' })).not.toBe(digest);
  });
});
