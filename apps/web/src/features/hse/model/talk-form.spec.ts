import { describe, expect, it } from 'vitest';
import { HSE_LIMITS, siteToday, talkDateInRange } from '@chantia/shared';
import { emptyTalk, participantsOf, talkBody, talkDays, talkErrorKey, talkProblems, topicShown, type TalkTeamMember } from './talk-form';

const NOW = new Date('2026-12-11T22:30:00.000Z');
const TEAM: TalkTeamMember[] = [
  { workerId: 'w-1', name: 'A', present: true },
  { workerId: 'w-2', name: 'B', present: false },
  { workerId: 'w-3', name: 'C', present: null },
];

describe('the days a talk may be held on', () => {
  it('the site’s today first — Tunis, past midnight there — then the talkDaysMax before it, every one taken by shared', () => {
    const days = talkDays(NOW);
    // 22:30 UTC is 23:30 in Tunis: still the 11th.
    expect(days[0]).toBe(siteToday(NOW));
    expect(days).toHaveLength(HSE_LIMITS.talkDaysMax + 1);
    expect(days.every((day) => talkDateInRange(day, days[0]!))).toBe(true);
    expect(new Set(days).size).toBe(days.length);
  });
});

describe('who is sent', () => {
  it('the present by the roll call, as changed by hand — each once, in the team’s order', () => {
    const draft = { ...emptyTalk('2026-12-11'), changed: { 'w-1': false, 'w-3': true } };
    expect(participantsOf(draft, TEAM)).toEqual(['w-3']);
    expect(participantsOf(emptyTalk('2026-12-11'), [...TEAM, TEAM[0]!])).toEqual(['w-1']);
  });
});

describe('talkProblems', () => {
  const ok = { ...emptyTalk(siteToday(NOW)), topic: 'heat' as const };

  it('a right talk: none', () => {
    expect(talkProblems(ok, TEAM, NOW)).toEqual([]);
  });

  it('a day out of shared’s range, ahead or too far back', () => {
    expect(talkProblems({ ...ok, date: '2026-12-12' }, TEAM, NOW)).toEqual([{ field: 'date', key: 'talkDateOutOfRange' }]);
    expect(talkProblems({ ...ok, date: '2026-12-03' }, TEAM, NOW)).toEqual([{ field: 'date', key: 'talkDateOutOfRange' }]);
  });

  it('no topic; « other » with nothing typed; a text too long', () => {
    expect(talkProblems({ ...ok, topic: null }, TEAM, NOW)).toEqual([{ field: 'topic', key: 'talkTopicRequired' }]);
    expect(talkProblems({ ...ok, topic: 'other', ownTopic: '   ' }, TEAM, NOW)).toEqual([{ field: 'topic', key: 'talkTopicRequired' }]);
    expect(talkProblems({ ...ok, topic: 'other', ownTopic: 'x'.repeat(HSE_LIMITS.talkTopicTextMax + 1) }, TEAM, NOW)).toEqual([{ field: 'topic', key: 'tooLong' }]);
  });

  it('nobody ticked, or more than talkParticipantsMax', () => {
    expect(talkProblems({ ...ok, changed: { 'w-1': false } }, TEAM, NOW)).toEqual([{ field: 'participants', key: 'talkParticipants' }]);
    const many = Array.from({ length: HSE_LIMITS.talkParticipantsMax + 1 }, (_, index) => ({ workerId: `w-${index}`, name: 'x', present: true }));
    expect(talkProblems(ok, many, NOW)).toEqual([{ field: 'participants', key: 'talkParticipants' }]);
  });

  it('notes too long', () => {
    expect(talkProblems({ ...ok, notes: 'x'.repeat(HSE_LIMITS.talkNotesMax + 1) }, TEAM, NOW)).toEqual([{ field: 'notes', key: 'tooLong' }]);
  });
});

describe('talkBody', () => {
  it('a code alone, or a text alone — notes null when empty', () => {
    expect(talkBody({ ...emptyTalk('2026-12-11'), topic: 'ppe', ownTopic: 'ignored' }, TEAM, 'r-1')).toEqual({
      requestId: 'r-1',
      date: '2026-12-11',
      topic: { code: 'ppe' },
      participants: ['w-1'],
      notes: null,
    });
    expect(talkBody({ ...emptyTalk('2026-12-11'), topic: 'other', ownTopic: ' Vent ', notes: ' x ' }, TEAM, 'r-1')).toMatchObject({ topic: { text: 'Vent' }, notes: 'x' });
  });
});

describe('a talk’s topic as shown', () => {
  it('a code of shared’s list; a text; anonymised; a code unknown — never raw', () => {
    expect(topicShown({ code: 'heat' })).toEqual({ kind: 'code', code: 'heat' });
    expect(topicShown({ text: 'Vent' })).toEqual({ kind: 'text', text: 'Vent' });
    expect(topicShown(null)).toEqual({ kind: 'anonymised' });
    expect(topicShown({ code: 'lightning' } as never)).toEqual({ kind: 'unknown' });
  });
});

describe('talkErrorKey', () => {
  it('the talk’s codes by name; any other said `invalid`', () => {
    expect(talkErrorKey('hse.errors.talkDateOutOfRange')).toBe('talkDateOutOfRange');
    expect(talkErrorKey('hse.errors.participantNotOnWorksite')).toBe('participantNotOnWorksite');
    expect(talkErrorKey('hse.errors.requestIdTaken')).toBe('requestIdTaken');
    expect(talkErrorKey('hse.errors.somethingNew')).toBe('invalid');
  });
});
